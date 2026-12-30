import { inspectAccountIdentifier, textSearchKey } from "../data/normalization.ts";
import type { Cell, Issue } from "./contracts.ts";

// El consentimiento sólo admite el número literal; nunca recupera ceros o dígitos.
export function identifierIssues(cell: Cell, column: string, numericAsWritten = false) {
  const errors: Issue[] = [], warnings: Issue[] = [];
  const add = (code: string, message: string): Issue => ({ code, message, column });
  if (!cell.value?.trim()) {
    errors.push(add("empty_identifier", "Identificador vacío."));
    return { errors, warnings };
  }
  const inspected = inspectAccountIdentifier(cell.value);
  if (cell.formula !== undefined || !["s", "str", "inlineStr", "text"].includes(cell.kind) || inspected.scientific) {
    const accepted = numericAsWritten && cell.kind === "n" && cell.formula === undefined && /^(0|[1-9]\d{0,14})$/.test(cell.value);
    (accepted ? warnings : errors).push(add(
      accepted ? "numeric_identifier_reviewed" : "identifier_loss",
      accepted ? "Número de cuenta aceptado expresamente tal como está escrito, dentro de su custodio. Original conservado; no se agregan ceros."
        : "Cuenta numérica, científica o calculada: puede haber perdido ceros o precisión. Recuperá el texto original; no se inventan ceros.",
    ));
  }
  if (inspected.edgeWhitespace || inspected.invisibleCharacters)
    warnings.push(add("identifier_format_review", "Cuenta con espacios en los extremos o caracteres invisibles. Revisá el literal y sus correspondencias; no se recorta, limpia ni une automáticamente."));
  return { errors, warnings };
}

/** Diagnóstico por ámbito. La clave de búsqueda jamás se usa para vincular cuentas. */
export type IdentifierReview = {
  scope: string; column: string; original: string; warnings: Issue[];
};

export function warnIdentifierVariants(entries: Iterable<IdentifierReview>) {
  const groups = new Map<string, Map<string, IdentifierReview[]>>();
  for (const entry of entries) {
    const { scope, column, original } = entry;
    const key = JSON.stringify([scope, column, textSearchKey(original)]);
    const variants = groups.get(key) ?? new Map<string, IdentifierReview[]>();
    const occurrences = variants.get(original) ?? [];
    occurrences.push(entry);
    variants.set(original, occurrences);
    groups.set(key, variants);
  }
  for (const variants of groups.values()) {
    if (variants.size < 2) continue;
    for (const occurrences of variants.values()) {
      for (const { column, warnings } of occurrences) {
        warnings.push({
          code: "identifier_variant", column,
          message: "Hay literales distintos con la misma clave de búsqueda. Revisá el custodio y la equivalencia antes de vincularlos.",
        });
      }
    }
  }
}
