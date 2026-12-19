import { intent } from '../web/intent.js'
import test from 'node:test'
import assert from 'node:assert/strict'
test('Local composer routing uses only the lead instruction', () => {
  for (const [text, route] of [
    ['Sửa lỗi đăng nhập', 'edit'],
    ['Please refactor the sidebar', 'edit'],
    ['Create an implementation plan', 'plan'],
    ['Lập kế hoạch migration', 'plan'],
    ['tra cứu giá', 'research'],
    ['Nghiên cứu chuyên sâu về AI', 'deep'],
    ['Read this screenshot', 'media'],
    ['Trích xuất văn bản từ ảnh', 'ocr'],
    ['Explain how to fix a bug', 'ask'],
    ['Fix this?', 'ask'],
    ['Đừng sửa file', 'ask'],
    ['Fix the bug without changes?', 'ask'],
    ['Review\nFix everything', 'ask'],
    ['Read README.md', 'ask'],
    ['', 'ask'],
  ])
    assert.equal(intent(text), route, text)
})
