export function wordsOf(line: string): string;
export function headingOf(row: string): { name: string; rest: string } | undefined;
export function withoutMarks(row: string): string;
export function withoutAdLibs(parts: readonly (readonly string[])[], options?: {
  names?: readonly string[];
  /** A line that is also the name of the song always stays. */
  title?: string;
  keep?: (part: number) => boolean;
}): { parts: string[][]; adLibs: number; hooks: number[] };
