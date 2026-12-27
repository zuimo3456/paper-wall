import type pg from "pg";
import {z} from "zod";

const revision=z.number().int().nonnegative();
const target=z.string().min(1).max(128);
const command=z.discriminatedUnion("type",[
  z.object({type:z.literal("registration"),paused:z.boolean(),revision}).strict(),
  z.object({type:z.literal("logout"),target,revision}).strict(),
  z.object({type:z.literal("permissions"),target,revision,rights:z.object({
    registration:z.boolean(),sessions:z.boolean()
  }).strict().nullable()}).strict()
]);

const deny=(status=403,error="该账号没有此项权限")=>({status,data:{error}});

export async function betaAdmin(pool:pg.Pool,actor:string,sessionId:string,action:unknown,privateOnly=false){
  const db=await pool.connect();
  let committed=false;
  try{
    const read=action==="access"||action==="list";
    await db.query(read?"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY":"BEGIN");
    // Serialize role changes and seat admission. Check the live session and
    // privileges after the lock, including when the tab has been open for hours.
    if(!read)await db.query("SELECT pg_advisory_xact_lock(200,50)");
    const {rows:[me]}=await db.query(`SELECT c.owner_id=$1 AS owner, c.revision, c.paused,
      s.user_id IS NOT NULL AS staff, s.registration, s.sessions
      FROM beta_control c LEFT JOIN beta_staff s ON s.user_id=$1 AND s.granted_by=c.owner_id
      WHERE EXISTS (SELECT 1 FROM session a JOIN "user" u ON u.id=a."userId"
        WHERE a.id=$2 AND u.id=$1 AND a."expiresAt">now())`,[actor,sessionId]);
    if(!me)return deny(401,"登录状态已失效");
    const allowed=!!(me.owner||me.staff);
    if(action==="access")return {status:200,data:{id:actor,allowed,owner:!!me.owner}};
    if(!allowed)return deny();
    if(action==="list"){
      const users=await db.query(`SELECT u.id,u.name,
        CASE WHEN $1 OR u.id=$2 THEN u.email ELSE left(u.email,1)||'***@'||split_part(u.email,'@',2) END AS email,
        u."createdAt",u."emailVerified" AS verified,
        CASE WHEN u.id=c.owner_id THEN 'owner' WHEN a.user_id IS NOT NULL THEN 'admin' ELSE 'member' END AS role,
        COALESCE(a.registration,false) AS registration, COALESCE(a.sessions,false) AS sessions,
        CASE WHEN b.reserved_until>now() THEN b.reserved_until END AS "reservedUntil",
        (SELECT count(*)::int FROM session s WHERE s."userId"=u.id AND s."expiresAt">now()) AS devices
        FROM "user" u CROSS JOIN beta_control c
        LEFT JOIN beta_staff a ON a.user_id=u.id AND a.granted_by=c.owner_id
        LEFT JOIN beta_seats b ON b.user_id=u.id
        ORDER BY (u.id=c.owner_id) DESC, u."createdAt" DESC`,[!!me.owner,actor]);
      const events=me.owner?(await db.query(`SELECT e.seq,e.action,e.created_at AS "createdAt",
        a.name AS actor,b.name AS subject FROM beta_events e
        LEFT JOIN "user" a ON a.id=e.actor LEFT JOIN "user" b ON b.id=e.subject
        ORDER BY e.seq DESC LIMIT 50`)).rows:[];
      return {status:200,data:{id:actor,revision:me.revision,paused:privateOnly||me.paused,privateOnly,users:users.rows,events,
        limit:(await db.query("SELECT count(*)::int AS n FROM beta_seats")).rows[0].n}};
    }
    const parsed=command.safeParse(action);
    if(!parsed.success)return deny(400,"操作参数无效");
    const cmd=parsed.data;
    if(cmd.revision!==me.revision)return deny(409,"权限或注册状态已更新，请刷新后重试");
    let label:string;
    if(cmd.type==="registration"){
      if(privateOnly)return deny(403,"本人私有内测不开放注册。");
      if(!me.owner&&!me.registration)return deny();
      await db.query("UPDATE beta_control SET paused=$1",[cmd.paused]);
      label=cmd.paused?"暂停注册":"恢复注册";
    }else{
      if(cmd.target===actor||(!me.owner&&(cmd.type==="permissions"||!me.sessions)))return deny();
      const {rows:[user]}=await db.query(`SELECT u."emailVerified" AS verified,
        u.id=c.owner_id AS owner, EXISTS(SELECT 1 FROM beta_staff WHERE user_id=u.id) AS staff
        FROM "user" u CROSS JOIN beta_control c WHERE u.id=$1 FOR UPDATE OF u`,[cmd.target]);
      if(!user||user.owner||(!me.owner&&user.staff)||(cmd.type==="permissions"&&!user.verified))return deny();
      if(cmd.type==="logout"){
        await db.query('DELETE FROM session WHERE "userId"=$1',[cmd.target]);
        label="结束全部登录会话";
      }else if(cmd.rights){
        const {registration,sessions}=cmd.rights;
        await db.query(`INSERT INTO beta_staff(user_id,granted_by,registration,sessions) VALUES ($1,$2,$3,$4)
          ON CONFLICT(user_id) DO UPDATE SET registration=excluded.registration,sessions=excluded.sessions`,
          [cmd.target,actor,registration,sessions]);
        label="授予名单查看"+(registration?"、注册管理":"")+(sessions?"、会话管理":"");
      }else{
        await db.query("DELETE FROM beta_staff WHERE user_id=$1",[cmd.target]);
        label="撤销管理员权限";
      }
    }
    await db.query("INSERT INTO beta_events(actor,subject,action) VALUES($1,$2,$3)",[actor,"target" in cmd?cmd.target:null,label]);
    await db.query("UPDATE beta_control SET revision=revision+1");
    await db.query("COMMIT");
    committed=true;
    return {status:200,data:{ok:true}};
  }finally{
    try{if(!committed)await db.query("ROLLBACK");}finally{db.release();}
  }
}
