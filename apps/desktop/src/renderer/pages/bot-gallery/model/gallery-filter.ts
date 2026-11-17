import { TEMPLATE_CATEGORIES, type TemplateCategory } from "@vex/core/templates/template-schema"
import type { TemplateListing } from "@vex/core/templates/template-schema"

/** The gallery's tabs: every template, then one per category. */
export const GALLERY_TABS: readonly ("All" | TemplateCategory)[] = ["All", ...TEMPLATE_CATEGORIES]

/** A gallery tab: "All" or a category. */
export type GalleryTab = (typeof GALLERY_TABS)[number]

/** The text a search matches against: name, tagline, description, creator, category and skills. */
function searchText(template: TemplateListing): string {
  return [
    template.name,
    template.tagline,
    template.description,
    template.creator,
    template.category,
    ...template.skillSummaries.map((skill) => skill.name),
  ]
    .join(" ")
    .toLowerCase()
}

/** Templates in the tab whose text holds every word of the query. */
export function filterTemplates(
  templates: readonly TemplateListing[],
  tab: GalleryTab,
  query: string,
): TemplateListing[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)

  return templates.filter((template) => {
    if (tab !== "All" && template.category !== tab) return false

    const text = searchText(template)

    return words.every((word) => text.includes(word))
  })
}
