const digitWords = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

export function parseManualOtp(input: string): string | null {
  const text = input.trim();
  if (/^\d{4,8}$/.test(text)) return text;

  const words = digitWords.join("|");
  const format = new RegExp(`\\b(?:${words})(?:_(?:${words})){5}\\b`, "gi");
  const matches = text.match(format);
  if (matches?.length !== 1) return null;

  return matches[0]
    .toLowerCase()
    .split("_")
    .map((word) => digitWords.indexOf(word))
    .join("");
}
