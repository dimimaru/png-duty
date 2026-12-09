export function slotAt(timestamp) {
  const p=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{
    timeZone:"Asia/Bangkok",year:"numeric",month:"2-digit",day:"2-digit",
    hour:"2-digit",hourCycle:"h23"
  }).formatToParts(new Date(timestamp)).map(x=>[x.type,x.value]));
  const date=p.year+"-"+p.month+"-"+p.day;
  const hour=Number(p.hour);
  if(hour<8){
    const previous=new Date(Date.parse(date+"T00:00:00Z")-86400000);
    return {date:previous.toISOString().slice(0,10),slot:"pm"};
  }
  return {date,slot:hour<16?"am":"pm"};
}
export function isDisplayJpeg(bytes) {
  if(bytes.length<1000||bytes[0]!==255||bytes[1]!==216||
    bytes.at(-2)!==255||bytes.at(-1)!==217)return false;
  for(let offset=2;offset+8<bytes.length;){
    if(bytes[offset]!==255)return false;
    const marker=bytes[offset+1];
    const length=bytes[offset+2]*256+bytes[offset+3];
    if(length<2||offset+2+length>bytes.length||marker===218)return false;
    if(marker===192){
      const height=bytes[offset+5]*256+bytes[offset+6];
      const width=bytes[offset+7]*256+bytes[offset+8];
      return width===480&&height===320;
    }
    offset+=2+length;
  }
  return false;
}
