import {readFileSync,statSync} from "node:fs";
import pg from "pg";
import {z} from "zod";
import {itemSchema} from "../lib/wall-model.ts";
import {accountRuntime} from "./runtime-config.ts";

const savedFields=z.object({
  revision:z.number().int().min(1).max(2147483647),
  updatedAt:z.number().int().nonnegative(),
});
const [command,file]=process.argv.slice(2);
if(!file||!["--check","--import"].includes(command)||statSync(file).size>20*1024*1024){
  throw new Error("Specify --check or --import and a wall backup under 20 MiB.");
}

// The wall schema is strict, so separate DB metadata before checking the payload.
const backup=z.object({items:z.array(z.record(z.string(),z.unknown()))}).parse(JSON.parse(readFileSync(file,"utf8")));
const items=backup.items.map(({revision,updatedAt,...payload})=>{
  const item=itemSchema.parse(payload);
  const fields=savedFields.parse({revision,updatedAt});
  return {item,...fields};
});
if(new Set(items.map(({item})=>item.id)).size!==items.length)throw new Error("Backup contains duplicate item IDs.");
const summary={records:items.length,archived:items.filter(({item})=>item.archivedAt!==null).length,
  layout:items.filter(({item})=>item.kind==="layout").length};

if(command==="--check"){
  console.log(JSON.stringify(summary));
}else{
  const runtime=accountRuntime(process.env);
  if(runtime.stage!=="owner-only")throw new Error("Import requires owner-only configuration.");
  const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1});
  try{
    const client=await pool.connect();
    try{
      await client.query("BEGIN");
      const owner=await client.query('SELECT id FROM "user" WHERE id=$1 AND "emailVerified" FOR KEY SHARE',[runtime.ownerId]);
      if(owner.rowCount!==1)throw new Error("Provision the selected owner first.");
      let imported=0;
      for(const {item,revision,updatedAt} of items){
        const result=await client.query(`INSERT INTO private_wall_items(user_id,id,kind,payload,revision,updated_at)
          VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (user_id,id) DO NOTHING`,
        [runtime.ownerId,item.id,item.kind,JSON.stringify(item),revision,updatedAt]);
        imported+=result.rowCount||0;
      }
      const verified=await client.query(`SELECT count(*)::int AS n FROM private_wall_items
        WHERE user_id=$1 AND id=ANY($2::uuid[])`,[runtime.ownerId,items.map(({item})=>item.id)]);
      if(verified.rows[0].n!==items.length)throw new Error("Imported IDs do not match the backup.");
      await client.query("COMMIT");
      console.log(JSON.stringify({...summary,imported,existing:items.length-imported}));
    }catch(error){
      await client.query("ROLLBACK");
      throw error;
    }finally{client.release();}
  }finally{await pool.end();}
}
