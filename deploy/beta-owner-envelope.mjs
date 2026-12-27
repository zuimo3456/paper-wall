import {readFileSync,writeFileSync,unlinkSync,existsSync} from "node:fs";
import {createPrivateKey,createPublicKey,generateKeyPairSync,diffieHellman,hkdfSync,createDecipheriv} from "node:crypto";
import {spawnSync} from "node:child_process";
import {resolve} from "node:path";
const KEY="/etc/paper-wall-beta/bootstrap-x25519.pem",CONTEXT="paperwall-private-beta-owner-20261227";
if(process.getuid()!==0)throw Error("Root required for one-time envelope.");
if(process.argv[2]==="--create"){
  if(existsSync(KEY))throw Error("Existing one-time key; do not overwrite.");
  const {privateKey,publicKey}=generateKeyPairSync("x25519");writeFileSync(KEY,privateKey.export({format:"pem",type:"pkcs8"}),{flag:"wx",mode:0o600});
  console.log("BETA_PUBLIC_KEY "+publicKey.export({format:"der",type:"spki"}).toString("base64"));
}else if(process.argv[2]==="--consume"){
  const encrypted=readFileSync(0,"utf8").trim();if(!/^[A-Za-z0-9_-]{100,2048}$/.test(encrypted))throw Error("Invalid envelope.");
  const env=JSON.parse(Buffer.from(encrypted,"base64url").toString("utf8"));const pub=createPublicKey({key:Buffer.from(env.ephemeral,"base64"),format:"der",type:"spki"});
  if(pub.asymmetricKeyType!=="x25519")throw Error("Unexpected key type");
  const priv=createPrivateKey(readFileSync(KEY));const shared=diffieHellman({privateKey:priv,publicKey:pub});const key=Buffer.from(hkdfSync("sha256",shared,Buffer.alloc(0),CONTEXT,32));
  const decipher=createDecipheriv("aes-256-gcm",key,Buffer.from(env.iv,"base64"));decipher.setAAD(Buffer.from(CONTEXT));decipher.setAuthTag(Buffer.from(env.tag,"base64"));
  const plain=Buffer.concat([decipher.update(Buffer.from(env.cipher,"base64")),decipher.final()]);key.fill(0);shared.fill(0);
  const root=resolve(import.meta.dirname,"..");const result=spawnSync("runuser",["-u","paper-wall-beta","--","/usr/local/bin/node","--env-file=/etc/paper-wall-beta/accounts.env",resolve(root,"accounts-server/provision-beta-owner.ts")],{cwd:root,input:plain,encoding:"utf8",maxBuffer:65536});plain.fill(0);
  if(result.status!==0||!result.stdout?.includes("BETA_OWNER_CREATED"))throw Error("Owner provisioning failed (credentials not displayed).");
  unlinkSync(KEY);console.log("BETA_OWNER_CREATED temporary_private_key_destroyed=true");
}else throw Error("Choose --create or --consume.");
