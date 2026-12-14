// Use the same versioned browser rules as the synchronous fallback.
const version=new URL(import.meta.url).search;
const ready=import("./chart-command-parser.mjs"+version).then(module=>module.default);
self.onmessage=async ({data:{id,method,args}})=>{
  try {
    const parser=await ready;
    let value;
    if (method==="commands") value=parser.split(args[0]).map(text=>({text,command:parser.parse(text)}));
    else if (method!=="warm") value=parser[method](...args);
    self.postMessage({id,value});
  } catch {
    self.postMessage({id,error:true});
  }
};
