// Picks how much visual polish (post-processing, shadows) the current device and crowd can afford.
// Pure function so the policy is unit-testable; URL overrides make it easy to compare looks in a browser:
//   ?quality=low|medium|high   ?fx=0|1   ?tone=neutral|aces|agx|none
export function resolveVisualQuality({ width = 1280, actorCount = 0, search = '' } = {}) {
  const params = new URLSearchParams(search);
  const forced = params.get('quality');
  const mobile = width < 700;
  const crowded = actorCount > 30;
  let tier = mobile ? 'low' : crowded ? 'medium' : 'high';
  if (forced === 'low' || forced === 'medium' || forced === 'high') tier = forced;
  let postFx = tier !== 'low';
  if (params.get('fx') === '0') postFx = false;
  if (params.get('fx') === '1') postFx = true;
  const tone = ['neutral', 'aces', 'agx', 'none'].includes(params.get('tone')) ? params.get('tone') : 'neutral';
  return {
    tier,
    postFx,
    tone,
    shadows: tier === 'high',
    shadowMapSize: tier === 'high' ? 2048 : 1024,
    maxPixelRatio: tier === 'high' ? 1.5 : 1,
    bloomStrength: tier === 'high' ? 0.5 : 0.35,
    detailedCharacters: tier !== 'low'
  };
}
