import {join as localPath} from "node:path";
// Run locally only with the user's explicit authorization to migrate the
// already-confirmed Beta owner's password hash. Output is authenticated ciphertext.
import pg from "pg";
import {readFileSync} from "node:fs";
import {createPublicKey,generateKeyPairSync,diffieHellman,hkdfSync,createCipheriv,randomBytes} from "node:crypto";
const remote=process.argv[2];if(!remote||!/^[A-Za-z0-9+/]{50,65}={0,2}$/.test(remote))throw Error("Cloud public key expected");
const remoteKey=createPublicKey({key:Buffer.from(remote,"base64"),format:"der",type:"spki"});if(remoteKey.asymmetricKeyType!=="x25519")throw Error("Unexpected public key type");
const {publicKey,privateKey}=generateKeyPairSync("x25519");
const shared=diffieHellman({privateKey,publicKey:remoteKey}),key=Buffer.from(hkdfSync("sha256",shared,Buffer.alloc(0),"paperwall-private-beta-owner-20261227",32));
const ownerEmail=process.env.PAPERWALL_OWNER_EMAIL?.trim().toLowerCase();
if(!ownerEmail)throw Error("Specify the confirmed owner via PAPERWALL_OWNER_EMAIL.");
const {password}=JSON.parse(readFileSync(localPath(process.env.LOCALAPPDATA,"PaperWall/beta-020/local-secrets.json"),"utf8"));
const db=new pg.Client({host:"127.0.0.1",port:55490,user:"paper_preview",password,database:"paper_beta_020"});
await db.connect();try{
  const {rows}=await db.query(`SELECT u.email,u.name,a.password AS hash FROM beta_control c JOIN "user" u ON c.owner_id=u.id JOIN account a ON a."userId"=u.id
    WHERE c.singleton AND u."emailVerified" AND lower(u.email)=$1 AND a."providerId"='credential'`,[ownerEmail]);
  if(rows.length!==1||!(/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(rows[0].hash)))throw Error("Confirmed owner credential not found");
  const plain=Buffer.from(JSON.stringify(rows[0])),iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key,iv);cipher.setAAD(Buffer.from("paperwall-private-beta-owner-20261227"));
  const encrypted=Buffer.concat([cipher.update(plain),cipher.final()]);plain.fill(0);key.fill(0);shared.fill(0);
  const envelope={ephemeral:publicKey.export({format:"der",type:"spki"}).toString("base64"),iv:iv.toString("base64"),tag:cipher.getAuthTag().toString("base64"),cipher:encrypted.toString("base64")};
  console.log(Buffer.from(JSON.stringify(envelope)).toString("base64url"));
}finally{await db.end();}
