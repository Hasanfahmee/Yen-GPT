export type StreamMode = "send" | "regenerate";

export type StreamPresentation = {
  mode: StreamMode | null;
  text: string;
  uiKey: string | null;
};

export function idleStreamPresentation(): StreamPresentation {
  return { mode: null, text: "", uiKey: null };
}

export function beginStreamPresentation(
  mode: StreamMode,
  uiKey: string,
): StreamPresentation {
  return { mode, text: "", uiKey };
}

export function updateStreamPresentation(
  current: StreamPresentation,
  text: string,
): StreamPresentation {
  return current.mode === null ? current : { ...current, text };
}

export function isStreamPresentationVisible(
  presentation: StreamPresentation,
): boolean {
  return presentation.mode !== null;
}
