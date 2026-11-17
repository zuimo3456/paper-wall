import {randomUUID} from "node:crypto";
import {hashPassword} from "better-auth/crypto";
import type pg from "pg";

export async function setOwnerPassword(pool:pg.Pool,ownerId:string,email:string,password:string){
  const passwordHash=await hashPassword(password);
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    await client.query('LOCK TABLE "user", account IN SHARE ROW EXCLUSIVE MODE');
    const users=await client.query<{id:string;email:string}>('SELECT id,email FROM "user" LIMIT 2');
    if(users.rows.length===0){
      await client.query('INSERT INTO "user" (id,name,email,"emailVerified","createdAt","updatedAt") VALUES ($1,$2,$3,true,now(),now())',[ownerId,"我",email]);
      await client.query('INSERT INTO account (id,"accountId","providerId","userId",password,"createdAt","updatedAt") VALUES ($1,$2,\'credential\',$2,$3,now(),now())',[randomUUID(),ownerId,passwordHash]);
    }else{
      if(users.rows.length!==1||users.rows[0].id!==ownerId||users.rows[0].email!==email)throw new Error("Existing account does not match the configured owner.");
      const updated=await client.query('UPDATE account SET password=$2,"updatedAt"=now() WHERE "userId"=$1 AND "providerId"=\'credential\'',[ownerId,passwordHash]);
      if(updated.rowCount!==1)throw new Error("Expected exactly one password account.");
      await client.query('DELETE FROM session WHERE "userId"=$1',[ownerId]);
    }
    await client.query("COMMIT");
  }catch(error){
    await client.query("ROLLBACK");
    throw error;
  }finally{client.release();}
}
