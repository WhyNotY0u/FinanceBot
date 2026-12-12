export type PetState = 'sleep'|'idle'|'blink'|'ears'|'tail'|'stretch'|'wake'|'joy'|'play'|'paw'
export const petImage = (state:PetState)=>state==='ears'||state==='tail'?'attentive':state
export function nextPetState(lastInteraction:number,now:number,random:number):PetState {
  if(now-lastInteraction>45000)return 'sleep'
  const poses:PetState[]=['blink','ears','tail','stretch','play']
  return poses[Math.min(poses.length-1,Math.max(0,Math.floor(random*poses.length)))]
}
