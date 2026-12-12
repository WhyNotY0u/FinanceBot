# Christmas Wonderland artwork

Generated with the built-in `image_gen` tool. No external image CDN, stock subscription, API key or runtime image generation is used. All runtime assets are local. Original PNGs remain in the local generated-images library; optimized production WebP/AVIF copies live beside this document. The user-referenced mockup was not attached in the conversation, so the written art direction is the reference for this first review.

## Assets and prompts

Shared direction: **Use case: stylized-concept. Premium detailed cozy storybook 3D game illustration. Soft rounded dimensional forms, tactile materials, velvety snow, warm amber light contrasting cool indigo-violet fill, lilac highlights, magical Christmas atmosphere. Not photographic, not flat or vector. No text, UI, numbers or watermark. Isolated assets use genuine alpha transparency.**

| Files | Runtime dimensions | Generation subject / prompt |
| --- | --- | --- |
| `village.webp`, `village.avif` | 1536 × 1024 | Landscape environment: snowy miniature alpine village along the bottom third, timber houses with glowing amber windows, snowy firs, curved snowy path, frozen river reflections and distant violet mountains. Upper two thirds mostly empty midnight indigo-violet sky, faint stars and soft turquoise aurora. No characters, kitten, UI or type. |
| `village-mobile.webp` | 960 × 640 | Reduced version of the same environment. |
| `house.webp`, `house-small.webp` | Up to 720 × 640 / 360 × 320 | Cozy two-story alpine fairytale home, ivory plaster and lavender timber beams, chunky snowy roof, golden glowing windows, chimney, wooden door, tiny firs, warm festive door garland, small snowy floating base. Three-quarter front view. |
| `car.webp`, `car-small.webp` | Up to 720 × 640 / 360 × 320 | Rounded vintage midnight-blue coupe, warm glowing headlights, ruby gift with golden ribbon and snowy miniature fir on the roof, frosted windows, small snowy base with winter trees. |
| `travel.webp`, `travel-small.webp` | Up to 720 × 640 / 360 × 320 | Enchanted miniature snowy mountain travel diorama, white and lavender passenger airplane above an alpine lake, frosted trees, snow mountains, tiny warm cabin, violet clouds, delicate golden sparkles. No airline logos. |
| `reserve.webp`, `reserve-small.webp` | Up to 720 × 640 / 360 × 320 | Thick clear glass savings jar with golden coins and magical particles, star-shaped stopper, purple velvet ribbon, snow, miniature fir and winter berries, golden inner glow and dimensional glass reflections. |
| `mug.webp` | Up to 720 × 640 | Rounded ivory hot cocoa mug with deep red knitted cozy, embossed gold star, marshmallows and cinnamon stick, snowy wooden coaster; no painted steam (steam is a separate animated layer). |
| `gift.webp` | Up to 720 × 640 | Ruby velvet gift box, generous golden satin ribbon bow, pillowy snowy base, tiny golden star ornaments and frosted berries, warm glow with blue-violet rim light. Also used for the user's other account categories, preserving their names. |
| `kitten-*.webp` poses | 360 × 360 each | Production sprite sheet: exactly 3 columns × 3 rows, same fluffy cream-white/ginger kitten in cranberry knitted Christmas scarf, full body, equal square cells, consistent identity, scale, camera and lighting, transparent gutters. Row 1: curled asleep; sitting awake; eyes closed/blink. Row 2: attentive with perked ears and tail to the right; long front-paw stretch; waking/yawning and raised paw. Row 3: joyful raised paws; playing with one snowflake; offering a paw affectionately. Detailed soft storybook 3D game character, amber eyes, tactile fur, cool rim light and warm key light. No labels, grid lines or background. |
| `kitten-rig-body.webp`, `kitten-ear-left.webp`, `kitten-ear-right.webp`, `kitten-rig-tail.webp` | 360 × 360 aligned layers | Alpha-separated layers from the generated attentive pose. Real raster ears and tail rotate independently around their bases; body breathing and pose crossfades are separate. No vector replacement character. |

## Processing and motion

PNG originals were resized, alpha-trimmed and encoded with Pillow as WebP (quality 80–86) and AVIF. Sprite cells retain their common 360px canvas. Isolated disconnected alpha artifacts were removed, preserving fur edges. This is asset optimization and layer separation, not a replacement of generated artwork.

The character is a raster sprite state machine with independently articulated raster ears/tail, breathing, pose transitions, randomized idle gestures, touch reactions and inactivity sleep. It is not an imported Rive skeleton or a continuous generated video. Disabled animations, power saving, reduced motion and application lifecycle stop the motion loops.

The background is an environment-only generated asset, not a screenshot of the financial UI. Aurora, snow, twinkling light, steam, globe particles, kitten, category art and financial controls are independent layers. Financial data is never baked into artwork.
