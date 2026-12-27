import type pg from "pg";
import {createHash,randomBytes} from "node:crypto";
const digest=(code:string)=>createHash("sha256").update(code).digest("hex");
const invalid=()=>Response.json({code:"INVITE_REQUIRED"},{status:403});

// Only the local trial runner injects this gate. One row per seat, no public
// issuance endpoint. A crash after a claim leaves the seat closed for review.
export async function localInvitations(pool:pg.Pool){
  const db=await pool.query("SELECT current_database() AS name,host(inet_server_addr()) AS host");
  if(!/^paper_trial_[a-f0-9]+$/.test(db.rows[0].name)||db.rows[0].host!=="127.0.0.1")throw Error("Isolated trial database required");
  await pool.query(`CREATE TABLE IF NOT EXISTS trial_seats (
    seat integer PRIMARY KEY CHECK (seat BETWEEN 1 AND 5), digest text UNIQUE NOT NULL,
    expires_at timestamptz NOT NULL, claimed_at timestamptz, revoked boolean NOT NULL DEFAULT false)`);
  async function issue(seat:number){
    const code=randomBytes(18).toString("base64url");
    const result=await pool.query(`INSERT INTO trial_seats(seat,digest,expires_at) VALUES ($1,$2,now()+interval '7 days')
      ON CONFLICT (seat) DO UPDATE SET digest=excluded.digest,expires_at=excluded.expires_at,revoked=false
      WHERE trial_seats.claimed_at IS NULL AND (trial_seats.revoked OR trial_seats.expires_at<=now())`,[seat,digest(code)]);
    if(!result.rowCount)throw Error("Seat occupied");
    return code;
  }
  async function revoke(seat:number){
    return (await pool.query("UPDATE trial_seats SET revoked=true WHERE seat=$1 AND claimed_at IS NULL",[seat])).rowCount===1;
  }
  async function gate(body:Buffer,register:(clean:Buffer)=>Promise<Response>){
    let input;
    try{input=JSON.parse(body.toString("utf8"));}catch{return invalid();}
    if(typeof input?.inviteCode!=="string"||!/^[a-zA-Z0-9_-]{24}$/.test(input.inviteCode)||typeof input.email!=="string")return invalid();
    const {inviteCode,...clean}=input;
    const hash=digest(inviteCode);
    const claim=await pool.query(`UPDATE trial_seats SET claimed_at=now()
      WHERE digest=$1 AND NOT revoked AND expires_at>now() AND claimed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM "user" WHERE lower(email)=lower($2))`,[hash,input.email.trim()]);
    if(!claim.rowCount)return invalid();
    const response=await register(Buffer.from(JSON.stringify(clean)));
    // Only a definitive rejection without an inserted user releases the slot.
    if(response.status>=400&&response.status<500){
      await pool.query(`UPDATE trial_seats SET claimed_at=NULL WHERE digest=$1
        AND NOT EXISTS (SELECT 1 FROM "user" WHERE lower(email)=lower($2))`,[hash,input.email.trim()]);
    }
    return response;
  }
  return {issue,revoke,gate};
}
