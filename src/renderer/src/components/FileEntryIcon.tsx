import {
  Braces,
  Container,
  Database,
  File,
  FileArchive,
  FileCode2,
  FileCog,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
  Package,
  Palette,
  SquareTerminal,
  type LucideIcon
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { fileVisualKind, type FileVisualKind } from '@/lib/fileVisual'

const FILE_VISUALS: Record<FileVisualKind, { icon: LucideIcon; color: string }> = {
  archive: { icon: FileArchive, color: 'text-amber-400/80' },
  code: { icon: FileCode2, color: 'text-foreground/65' },
  config: { icon: FileCog, color: 'text-slate-400' },
  container: { icon: Container, color: 'text-sky-400/85' },
  database: { icon: Database, color: 'text-emerald-400/80' },
  file: { icon: File, color: 'text-muted-foreground/70' },
  html: { icon: FileCode2, color: 'text-orange-400/85' },
  image: { icon: FileImage, color: 'text-fuchsia-400/75' },
  javascript: { icon: FileCode2, color: 'text-yellow-400/85' },
  json: { icon: Braces, color: 'text-yellow-500/80' },
  markdown: { icon: FileText, color: 'text-sky-300/80' },
  package: { icon: Package, color: 'text-red-400/80' },
  react: { icon: FileCode2, color: 'text-cyan-300/90' },
  shell: { icon: SquareTerminal, color: 'text-emerald-400/80' },
  style: { icon: Palette, color: 'text-pink-400/80' },
  text: { icon: FileText, color: 'text-muted-foreground/75' },
  typescript: { icon: FileCode2, color: 'text-blue-400/90' }
}

/** Compact explorer icon; repo identity remains a separate colored dot. */
export function FileEntryIcon({
  name,
  kind,
  open = false,
  className
}: {
  name: string
  kind: 'dir' | 'file'
  open?: boolean
  className?: string
}): React.JSX.Element {
  if (kind === 'dir') {
    const Icon = open ? FolderOpen : Folder
    return <Icon className={cn('shrink-0 text-amber-300/75', className)} size={14} />
  }
  const visual = FILE_VISUALS[fileVisualKind(name)]
  const Icon = visual.icon
  return <Icon className={cn('shrink-0', visual.color, className)} size={14} />
}
