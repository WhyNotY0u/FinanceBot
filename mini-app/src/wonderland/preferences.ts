export type Appearance = {
  theme:'standard'|'wonderland'; snow:boolean; kitten:boolean; animations:boolean;
  sounds:boolean; intensity:'low'|'medium'|'high'; powerSave:boolean;
}
export const appearanceKey = 'mf-christmas-appearance-v1'
export const defaultAppearance: Appearance = {theme:'wonderland',snow:true,kitten:true,animations:true,sounds:false,intensity:'medium',powerSave:false}
export function parseAppearance(raw: string | null): Appearance {
  let value: Partial<Appearance> = {}
  try { value = JSON.parse(raw ?? '{}') ?? {} } catch { /* Use safe defaults for a damaged preference. */ }
  const result = {...defaultAppearance}
  for (const key of ['snow','kitten','animations','sounds','powerSave'] as const)
    if (typeof value[key] === 'boolean') result[key] = value[key]
  if (value.theme === 'standard' || value.theme === 'wonderland') result.theme = value.theme
  if (['low','medium','high'].includes(value.intensity ?? '')) result.intensity = value.intensity!
  return result
}
export function particleBudget(appearance: Appearance, width: number) {
  if (appearance.powerSave || !appearance.animations || !appearance.snow) return 0
  const base = {low:22,medium:48,high:80}[appearance.intensity]
  return width < 600 ? Math.min(48,base) : base
}
