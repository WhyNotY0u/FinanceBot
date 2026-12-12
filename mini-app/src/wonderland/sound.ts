let context:AudioContext|undefined
export function primeSound(enabled:boolean) {
  if(!enabled)return
  try {context??=new AudioContext();void context.resume().catch(()=>{})}catch{/* Sound is optional in restricted clients. */}
}
export function pauseSound(){if(context?.state==='running')void context.suspend().catch(()=>{})}
export function successSound(enabled:boolean) {
  if(!enabled||!context||context.state!=='running')return
  for(const [index,frequency] of [784,988,1175].entries()) {
    const oscillator=context.createOscillator(),gain=context.createGain(),time=context.currentTime+index*.075
    oscillator.type='sine';oscillator.frequency.value=frequency
    gain.gain.setValueAtTime(0,time);gain.gain.linearRampToValueAtTime(.025,time+.025);gain.gain.exponentialRampToValueAtTime(.0001,time+.45)
    oscillator.connect(gain);gain.connect(context.destination);oscillator.start(time);oscillator.stop(time+.5)
  }
}
