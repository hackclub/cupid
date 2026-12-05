// Errors from the API in a form, as the old pages showed them: next to the
// field the error names (err.data.field) when the form has one, otherwise in
// the form's error line; then a wiggle (c-nope) and the focus on the field.
//   root    the form (or dialog) the fields are in
//   errs    reactive {field: message}, with a 'form' entry for the error line
//   err     the ApiError

export function showFormError(root: Element | null | undefined, errs: Record<string, string>, err: any) {
  const field: string | undefined = err?.data?.field;
  const key = field && field in errs ? field : 'form';
  for (const k of Object.keys(errs)) errs[k] = k === key ? err?.message || String(err) : '';
  nextTick(() => {
    const raw = field ? root?.querySelector<HTMLElement>(`[name="${CSS.escape(field)}"]`) : null;
    const input = raw && !raw.hidden ? raw : null;
    replay(input || root?.querySelector(`[data-error-for="${key}"]`) || root, 'c-nope');
    input?.focus();
  });
}
