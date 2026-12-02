const fs=require('fs');
const [,, file, pat]=process.argv;
const re=new RegExp(pat);
fs.readFileSync(file,'utf8').split(/\r?\n/).forEach((l,i)=>{if(re.test(l))console.log((i+1)+': '+l.trim().slice(0,170));});
