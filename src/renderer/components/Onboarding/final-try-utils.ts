export function selectFinalTrySuggestion(
  prompt: string,
  setInputValue: (value: string) => void,
  clearVoiceError: () => void,
): void {
  setInputValue(prompt);
  clearVoiceError();
}
