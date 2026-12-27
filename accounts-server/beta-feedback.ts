import type pg from "pg";
import {z} from "zod";

const category=z.enum(["使用建议","操作异常","同步问题"]);
const input=z.object({id:z.string().uuid(),category,body:z.string().trim().min(1).max(1200)}).strict();
const imported=z.object({format:z.literal("paperwall-beta-feedback-v1"),id:z.string().uuid(),
  name:z.string().trim().min(1).max(120),email:z.string().trim().email().max(254),category,body:z.string().trim().min(1).max(1200),
  createdAt:z.string().datetime({offset:true})}).strict();
const listing=z.object({page:z.number().int().min(1).max(10000)}).strict();
const denied=(status:number,error:string)=>({status,data:{error}});

/** Only installed by the isolated local Beta application. Feedback contains
 * explicitly submitted text, never wall items, diagnostics or auth secrets. */
export async function betaFeedback(pool:pg.Pool,actor:string,sessionId:string,action:"submit"|"inbox"|"import",value:unknown){
  const parsed=action==="submit"?input.safeParse(value):action==="import"?imported.safeParse(value):listing.safeParse(value);
  if(!parsed.success)return denied(400,"请检查反馈类型和内容（1–1200 字）。");
  const db=await pool.connect();let committed=false;
  try{
    await db.query(action==="inbox"?"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY":"BEGIN");
    if(action==="submit")await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[actor]);
    const {rows:[who]}=await db.query(`SELECT c.owner_id=$1 AS owner FROM beta_control c
      WHERE EXISTS (SELECT 1 FROM session s JOIN "user" u ON u.id=s."userId"
       WHERE s.id=$2 AND u.id=$1 AND s."expiresAt">now())`,[actor,sessionId]);
    if(!who)return denied(401,"请登录账号后再操作。");
    if(action!=="submit"&&!who.owner)return denied(403,"只有所有者可以查看或导入内测反馈。");
    if(action==="import"){
      const file=imported.parse(parsed.data);
      const put=await db.query(
        "INSERT INTO beta_imported_feedback(id,name,email,category,body,reported_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id",
        [file.id,file.name,file.email,file.category,file.body,file.createdAt]);
      if(!put.rowCount)return denied(409,"这份反馈文件已经导入，不会重复保存。");
      await db.query("COMMIT");committed=true;return {status:200,data:{ok:true}};
    }
    if(action==="inbox"){
      const {page}=listing.parse(parsed.data),size=50;
      const {rows:[count]}=await db.query("SELECT ((SELECT count(*) FROM beta_feedback)+(SELECT count(*) FROM beta_imported_feedback))::int AS total");
      const rows=await db.query(`SELECT * FROM (
        SELECT f.id,f.category,f.body,f.created_at AS "createdAt",f.created_at AS "receivedAt",u.name,u.email,u."emailVerified" AS "emailVerified",'local' AS source
        FROM beta_feedback f JOIN "user" u ON u.id=f.user_id
        UNION ALL
        SELECT i.id,i.category,i.body,i.reported_at AS "createdAt",i.imported_at AS "receivedAt",i.name,i.email,false AS "emailVerified",'imported' AS source
        FROM beta_imported_feedback i) all_feedback ORDER BY "receivedAt" DESC,source,id,email LIMIT $1 OFFSET $2`,[size,(page-1)*size]);
      return {status:200,data:{id:actor,page,total:count.total,pageSize:size,feedback:rows.rows}};
    }
    const entry=input.parse(parsed.data);
    const existing=await db.query("SELECT category,body FROM beta_feedback WHERE user_id=$1 AND id=$2",[actor,entry.id]);
    if(existing.rowCount){const row=existing.rows[0];return row.category===entry.category&&row.body===entry.body?{status:200,data:{ok:true}}:denied(409,"该反馈编号已提交其他内容，请重新提交。");}
    const {rows:[count]}=await db.query("SELECT count(*)::int AS count FROM beta_feedback WHERE user_id=$1 AND created_at>now()-interval '24 hours'",[actor]);
    if(count.count>=10)return denied(429,"今天提交的反馈较多，请明天再试。");
    await db.query("INSERT INTO beta_feedback(user_id,id,category,body) VALUES($1,$2,$3,$4)",[actor,entry.id,entry.category,entry.body]);
    await db.query("COMMIT");committed=true;
    return {status:200,data:{ok:true}};
  }finally{try{if(!committed)await db.query("ROLLBACK");}finally{db.release();}}
}
