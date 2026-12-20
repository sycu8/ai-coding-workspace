import { startAgent } from './continuation.js'
// Only examine the user's lead instruction, never pasted source or reference blocks.
export function intent(text) {
  const q = text
    .trim()
    .split('\n')[0]
    .slice(0, 500)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('đ', 'd')
    .replace(/^(?:(?:please|can you|could you|hay|ban hay|giup toi|vui long) +)+/, '')
  if (/^(?:don't|do not|never|khong|dung|explain|how|why|giai thich|tai sao)\b/.test(q)) return 'ask'
  if (
    /\b(?:(?:viet|tao|write|create|generate|compose|build|improve|sua|chinh sua|toi uu) (?:a |an |the |mot )?(?:system )?prompts?|write a plan|viet ke hoach|huong dan|suggestions?|only explain|without (?:edits|changes)|chi giai thich|khong (?:duoc )?(?:sua|chinh|thay doi)|read.only)\b/.test(
      q,
    )
  )
    return 'ask'
  if (startAgent(text)) return 'edit'
  if (/^(?:ocr|extract text from|trich xuat (?:van ban|chu) tu)\b/.test(q)) return 'ocr'
  if (
    /^(?:analy[sz]e|inspect|read|summari[sz]e|phan tich|doc|xem|tom tat)\b.{0,45}\b(?:image|photo|screenshot|video|reel|anh|hinh)\b/.test(
      q,
    )
  )
    return 'media'
  if (/^(?:deep research|nghien cuu (?:chuyen )?sau)\b/.test(q)) return 'deep'
  if (
    /^(?:research|search (?:the )?web|web search|look up|tra cuu|nghien cuu|tim (?:tren )?(?:web|internet))\b/.test(
      q,
    )
  )
    return 'research'
  if (
    /^(?:plan|design a plan|create (?:a |an )?(?:implementation )?plan|lap ke hoach|len ke hoach|de xuat kien truc)\b/.test(
      q,
    )
  )
    return 'plan'
  if (/\b(?:read only|no edits|do not|don't|khong sua|khong thay doi|chi phan tich)\b|\?/.test(q))
    return 'ask'
  if (
    /^(?:fix|edit|implement|refactor|patch|write tests?|add|remove|rename|replace|delete|redesign|update|change|improve|modify|build|sua|chinh sua|chinh|them|bo|xoa|doi|thay doi|cap nhat|nang cap|toi uu|viet test|trien khai|tao ham|them tinh nang)\s+\S/.test(
      q,
    )
  )
    return 'edit'
  return 'ask'
}
