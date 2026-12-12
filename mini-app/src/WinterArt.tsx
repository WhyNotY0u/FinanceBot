export function WinterTree() {
  return <svg className="winter-tree" viewBox="0 0 200 210" fill="none" aria-hidden="true">
    <ellipse cx="104" cy="190" rx="71" ry="10" fill="#102f29" opacity=".35"/>
    <path d="m105 16 5 10 11 2-8 8 2 11-10-5-10 5 2-11-8-8 11-2Z" fill="#edce86"/>
    <path d="m105 39-32 50h16l-40 49h24l-40 42h144l-40-42h24l-40-49h16Z" fill="#22574a"/>
    <path d="m105 39 32 50h-16l40 49h-24l40 42h-72Z" fill="#19463c"/>
    <path d="M84 76c18 10 32 11 43 9M68 118c26 14 48 18 74 14M52 161c36 13 73 15 107 9" stroke="#d7b96e" strokeWidth="2" strokeLinecap="round"/>
    <path d="M98 180h14v14H98z" fill="#b89b61"/>
    <circle cx="93" cy="90" r="5" fill="#df816e"/><circle cx="122" cy="118" r="5" fill="#e8c578"/>
    <circle cx="81" cy="142" r="5" fill="#e8c578"/><circle cx="131" cy="158" r="6" fill="#df816e"/>
    <path d="M28 173h32v24H28z" fill="#c97561"/><path d="M41 173h5v24h-5zM25 171h38v7H25z" fill="#f2d69b"/>
    <path d="M145 180h31v19h-31z" fill="#e3d9bd"/><path d="M158 180h5v19h-5z" fill="#b86654"/>
    <path d="m37 44 2 5 5 2-5 2-2 5-2-5-5-2 5-2Zm124 12 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" fill="#f2d69b"/>
    <circle cx="44" cy="112" r="2" fill="#fff5d9"/><circle cx="157" cy="104" r="2" fill="#fff5d9"/>
    <circle cx="66" cy="29" r="2" fill="#fff5d9"/><circle cx="172" cy="140" r="2" fill="#fff5d9"/>
  </svg>
}
export function DreamArt({id}:{id:string}) {
  return <svg className="dream-art" viewBox="0 0 160 100" fill="none" aria-hidden="true">
    <circle cx="125" cy="25" r="15" fill="currentColor" opacity=".1"/>
    <path d="m17 25 2 4 5 1-4 3 1 5-4-2-4 2 1-5-4-3 5-1Z" fill="currentColor" opacity=".55"/>
    {id === 'apartment' ? <>
      <path d="M36 84V41l35-24 36 24v43" fill="currentColor" opacity=".12"/>
      <path d="m27 44 44-30 44 30M36 40v44h71V40" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/>
      <path d="M60 84V60h23v24M48 44h12v12H48zm35 0h12v12H83z" stroke="currentColor" strokeWidth="2"/>
      <path d="m116 62 12-19 12 19h-6l10 13h-32l10-13Zm12 13v11" stroke="currentColor" strokeWidth="1.5"/>
      <path d="M24 87h120M36 40l35-24 36 24" stroke="currentColor" strokeWidth="3" strokeLinecap="round" opacity=".35"/>
    </> : id === 'car' ? <>
      <path d="m38 49 12-22h47l17 22 15 7v22H27V57Z" fill="currentColor" opacity=".12"/>
      <path d="m38 49 12-22h47l17 22 15 7v22H27V57l11-8Zm0 0h76M72 28v21" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/>
      <circle cx="48" cy="77" r="10" fill="var(--card)" stroke="currentColor" strokeWidth="2"/><circle cx="108" cy="77" r="10" fill="var(--card)" stroke="currentColor" strokeWidth="2"/>
      <path d="M27 61h15m73 0h13M67 61h12M61 16h29v11H61zm14 0v11m-2-12c-12-9-16 0 0 0Zm4 0c12-9 16 0 0 0Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
      <path d="M17 89h126" stroke="currentColor" opacity=".35"/>
    </> : <>
      <path d="m24 85 35-46 25 33 17-22 34 35Z" fill="currentColor" opacity=".12"/>
      <path d="m24 85 35-46 25 33 17-22 34 35M46 56l13 7 11-8" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/>
      <path d="m76 32 19-3 27-15 5 4-18 16 20 1 4 6-30 2-9 9-5-2 3-10-16-3Z" fill="var(--card)" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/>
      <path d="M21 19c13-9 31-5 38 5M15 29c13-9 31-5 38 5M18 89h125" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity=".4"/>
    </>}
  </svg>
}
