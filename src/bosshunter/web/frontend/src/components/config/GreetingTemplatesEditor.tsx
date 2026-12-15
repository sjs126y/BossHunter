import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export interface GreetingTemplate {
  label: string
  description: string
  greeting: string
}

export function greetingTemplatesError(value: unknown): string | null {
  if (value == null) return null
  if (!Array.isArray(value)) return '分岗位招呼语格式不正确，请重新添加标签。'
  const seen = new Set<string>()
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index] as Partial<GreetingTemplate> | null
    if (!item || typeof item !== 'object') return `第 ${index + 1} 个分岗位招呼语格式不正确。`
    const label = String(item.label ?? '').trim()
    const description = String(item.description ?? '').trim()
    const greeting = String(item.greeting ?? '').trim()
    if (!label) return `第 ${index + 1} 个分岗位招呼语缺少标签名称。`
    if (label.length > 40) return `标签「${label}」不能超过 40 字。`
    if (seen.has(label.toLowerCase())) return `标签名称重复：${label}`
    seen.add(label.toLowerCase())
    if (!description) return `标签「${label}」需要填写判定说明，供 AI 识别岗位。`
    if (description.length > 500) return `标签「${label}」的判定说明不能超过 500 字。`
    if (!greeting) return `标签「${label}」的招呼语不能为空。`
    if (greeting.length > 300) return `标签「${label}」的招呼语不能超过 300 字。`
  }
  return null
}

export function GreetingTemplatesEditor({
  value,
  onChange,
}: {
  value: unknown
  onChange: (value: GreetingTemplate[]) => void
}) {
  const rows: GreetingTemplate[] = Array.isArray(value)
    ? value.map(item => ({
        label: String((item as Partial<GreetingTemplate> | null)?.label ?? ''),
        description: String((item as Partial<GreetingTemplate> | null)?.description ?? ''),
        greeting: String((item as Partial<GreetingTemplate> | null)?.greeting ?? ''),
      }))
    : []
  const error = greetingTemplatesError(value)
  const update = (index: number, field: keyof GreetingTemplate, next: string) => {
    onChange(rows.map((item, row) => (row === index ? { ...item, [field]: next } : item)))
  }
  return (
    <div className="space-y-3">
      {rows.map((item, index) => (
        <div key={index} className="space-y-2 rounded-md border border-card-border p-3">
          <div className="flex items-end gap-2">
            <label className="flex-1 text-xs text-muted">标签名称
              <Input
                aria-label={`标签 ${index + 1} 名称`}
                value={item.label}
                maxLength={40}
                placeholder="如：java后端"
                onChange={event => update(index, 'label', event.target.value)}
              />
            </label>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`删除标签 ${index + 1}`}
              onClick={() => onChange(rows.filter((_, row) => row !== index))}
            >
              删除
            </Button>
          </div>
          <label className="block text-xs text-muted">判定说明（给 AI 看的分类标准）
            <textarea
              aria-label={`标签 ${index + 1} 判定说明`}
              value={item.description}
              rows={2}
              maxLength={500}
              placeholder="如：以 Java / Spring 后端开发为主的岗位，日常写业务接口、数据库、微服务"
              onChange={event => update(index, 'description', event.target.value)}
              className="mt-1 w-full resize-y rounded-md border border-card-border bg-surface px-3 py-2 text-sm text-foreground outline-none placeholder:text-muted focus:border-primary"
            />
          </label>
          <label className="block text-xs text-muted">招呼语（命中后用这条，最多 300 字）
            <textarea
              aria-label={`标签 ${index + 1} 招呼语`}
              value={item.greeting}
              rows={3}
              maxLength={300}
              placeholder="填写这个标签岗位使用的招呼语"
              onChange={event => update(index, 'greeting', event.target.value)}
              className="mt-1 w-full resize-y rounded-md border border-card-border bg-surface px-3 py-2 text-sm text-foreground outline-none placeholder:text-muted focus:border-primary"
            />
          </label>
        </div>
      ))}
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => onChange([...rows, { label: '', description: '', greeting: '' }])}
      >
        添加标签
      </Button>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      {!rows.length && <p className="text-xs text-muted">未配置标签时，所有岗位都使用上面的固定招呼语。</p>}
    </div>
  )
}
