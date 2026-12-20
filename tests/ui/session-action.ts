export async function createSessionAction(
  _previous: { error?: string } | null,
  formData: FormData,
) {
  const submitted = window as Window & {
    __submitted?: Record<string, string>[];
  };
  submitted.__submitted ??= [];
  submitted.__submitted.push(
    Object.fromEntries(formData) as Record<string, string>,
  );
  if (window.__guidedActionPending) await window.__guidedActionPending;
  return { error: "Test action intercepted; no session was created." };
}

export async function continueInChatAction() {
  return { error: "Test action intercepted; no chat was created." };
}
