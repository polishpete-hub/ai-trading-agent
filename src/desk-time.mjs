export const DESK_TZ='America/New_York';
const formats=new Map();
export function zonedParts(value=Date.now(),zone=DESK_TZ){
  if(!formats.has(zone))formats.set(zone,new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}));
  const x=Object.fromEntries(formats.get(zone).formatToParts(new Date(value)).map(p=>[p.type,p.value]));
  return {day:`${x.year}-${x.month}-${x.day}`,minute:Number(x.hour)*60+Number(x.minute),second:Number(x.second)};
}
export function shiftDay(day,n){if(!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error('Invalid date');return new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);}
export function weekday(day){return new Date(day+'T12:00:00Z').getUTCDay();}
export function nextWeekday(day){while([0,6].includes(weekday(day)))day=shiftDay(day,1);return day;}
export function tradeDate(now=Date.now()){const p=zonedParts(now);return nextWeekday(p.minute>=1080?shiftDay(p.day,1):p.day);}
export function zonedInstant(day,clock,zone=DESK_TZ){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(clock))throw Error('Invalid local date/time');
  const [h,m,s=0]=clock.split(':').map(Number),target=Date.parse(`${day}T${clock.length===5?clock+':00':clock}Z`);let guess=target;
  for(let i=0;i<4;i++){const p=zonedParts(guess,zone),actual=Date.parse(p.day+'T00:00:00Z')+p.minute*60000+p.second*1000;guess+=target-actual;}
  const check=zonedParts(guess,zone);if(check.day!==day||check.minute!==h*60+m||check.second!==s)throw Error('Nonexistent local time');
  return new Date(guess).toISOString();
}
export function inQuietPeriod(now,start,end){const min=zonedParts(now).minute,clock=s=>Number(s.slice(0,2))*60+Number(s.slice(3));const a=clock(start),b=clock(end);return a===b?false:a<b?min>=a&&min<b:min>=a||min<b;}
export function dueBriefSlots(now,settings,completed={}){
  const p=zonedParts(now);if([0,6].includes(weekday(p.day)))return [];
  return settings.briefTimes.map(time=>({key:`${p.day}@${time}`,scheduledAt:zonedInstant(p.day,time),time,day:p.day})).filter(s=>!completed[s.key]&&Date.parse(s.scheduledAt)<=now&&now-Date.parse(s.scheduledAt)<settings.catchUpMinutes*60000);
}
