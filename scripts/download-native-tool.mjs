// Range downloads retain partial progress on slow large archive responses.
// The caller verifies the completed archive against the publisher's checksum.
import {spawn} from 'node:child_process';
import {mkdir,stat,open,readFile,appendFile,writeFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
const [url,target,totalText,proxy]=process.argv.slice(2);
const total=Number(totalText),chunkSize=4*1024*1024;
if(!url?.startsWith('https://')||!target||!Number.isSafeInteger(total)||total<=0)throw new Error('Expected HTTPS URL, output and archive size.');
const directory=target+'.parts';await mkdir(directory,{recursive:true});
async function download(index){
  const start=index*chunkSize,end=Math.min(total-1,start+chunkSize-1),file=`${directory}/${index}`;
  if(await stat(file).then(value=>value.size===end-start+1).catch(()=>false))return;
  for(let attempt=0;attempt<20;attempt++){
    const completed=await stat(file).then(value=>value.size).catch(()=>0);
    if(completed===end-start+1){console.log(`Archive chunk ${index+1}/${Math.ceil(total/chunkSize)}`);return;}
    if(completed>end-start+1)throw new Error('Unexpected partial archive size.');
    const requestStart=start+completed,requestEnd=Math.min(end,requestStart+1024*1024-1),tail=file+'.tail';
    await writeFile(tail,Buffer.alloc(0));
    const args=['--fail','--location','--silent','--show-error','--connect-timeout','15','--max-time','60','--range',`${requestStart}-${requestEnd}`,'--output',tail];
    if(proxy)args.push('--proxy',proxy);
    args.push(url);
    const code=await new Promise((resolve,reject)=>{const child=spawn('curl.exe',args,{stdio:'inherit',windowsHide:true});child.on('error',reject);child.on('exit',resolve);});
    const received=await stat(tail).then(value=>value.size).catch(()=>0);
    if((code===0||code===28)&&received>0&&received<=requestEnd-requestStart+1){await appendFile(file,await readFile(tail));}
  }
  throw new Error(`Download failed for chunk ${index}`);
}
let next=0;const count=Math.ceil(total/chunkSize);
await Promise.all(Array.from({length:6},async()=>{while(next<count){const index=next++;await download(index);}}));
const output=await open(target,'w');
try{for(let index=0;index<count;index++){for await(const bytes of createReadStream(`${directory}/${index}`)){await output.writeFile(bytes);}}}finally{await output.close();}
if((await stat(target)).size!==total)throw new Error('Archive size mismatch.');
