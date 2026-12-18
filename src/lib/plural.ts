/** Word forms for 1, 2–4 and 5+ (e.g. событие / события / событий). */
export interface WordForms {
  one: string;
  few: string;
  many: string;
}

const rules = new Intl.PluralRules("ru");

/** "3 события": the number with the word in the matching Russian form. */
export function countOf(count: number, forms: WordForms): string {
  const rule = rules.select(count);
  const word =
    rule === "one" ? forms.one : rule === "few" ? forms.few : forms.many;
  return `${count} ${word}`;
}
