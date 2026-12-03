export interface ArchitectureDocument {
  id: string;
  title: string;
  slug?: string;
  description?: string;
  keywords?: string[];
  tags?: string[];
  sidebarPosition?: number;
  architectureId?: string;
  parentId?: string;
  draft?: boolean;
  filePath: string;
  content: string;
}
