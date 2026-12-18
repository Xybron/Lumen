import type { ClipCaptionFont, ClipCaptionStyle, ClipCaptionWord, ClipTimelineItem } from './clips';

/** The subset of the 2D canvas API the renderer uses (HTML canvas and @napi-rs/canvas). */
export interface CaptionContext {
  font: string;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineJoin: string;
  miterLimit: number;
  textBaseline: string;
  textAlign: string;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  measureText(text: string): { width: number };
  fillText(text: string, x: number, y: number): void;
  strokeText(text: string, x: number, y: number): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  closePath(): void;
  fill(): void;
  stroke(): void;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
}
export interface CaptionFontFile { family: string; path: string; style: 'normal' | 'italic' }
export const CAPTION_LINE_HEIGHT: number;
export const CAPTION_POP_SCALE: number;
export const CAPTION_FONT_FILES: readonly CaptionFontFile[];
export const CAPTION_FONTS: readonly ClipCaptionFont[];
export function captionFontStack(font: ClipCaptionFont | undefined): string;
export function captionFont(style: { font?: ClipCaptionFont; fontWeight: number }, px: number): string;
export function captionWordText(text: string, style: Pick<ClipCaptionStyle, 'uppercase'>): string;
export function captionTransparent(color: string | undefined): boolean;
export function cssColor(color: string): string;
export function mixColor(from: string, to: string, amount: number): string;
export function readableOn(color: string): string;
export function captionMetrics(style: Pick<ClipCaptionStyle, 'background' | 'glow'>, px: number): { boxed: boolean; lineHeight: number; padX: number };
export function fitCaptionFont(texts: readonly string[], style: Pick<ClipCaptionStyle, 'animation' | 'background' | 'glow'>, boxWidth: number, boxHeight: number, basePx: number, measure: (text: string, px: number) => number): number;
export interface CaptionLayout {
  fontPx: number;
  words: { text: string; x: number; width: number; line: number; emphasis: boolean }[];
  lines: { width: number; y: number }[];
  blockWidth: number;
  blockHeight: number;
  top: number;
}
export function layoutCaption(context: CaptionContext, words: readonly Pick<ClipCaptionWord, 'text' | 'emphasis'>[], style: ClipCaptionStyle, boxWidth: number, boxHeight: number, frameHeight: number): CaptionLayout;
export function drawCaption(context: CaptionContext, words: readonly Pick<ClipCaptionWord, 'text' | 'emphasis'>[], active: number, style: ClipCaptionStyle, boxWidth: number, boxHeight: number, frameHeight: number): CaptionLayout | null;
export type TitleStyle = Pick<ClipTimelineItem, 'text' | 'font' | 'fontSize' | 'fontWeight' | 'color' | 'background' | 'align' | 'label'>;
export interface TitleLayout { fontPx: number; lines: { text: string; width: number }[]; lineHeight: number; padX: number; padY: number; blockWidth: number; blockHeight: number; left: number; top: number; label: { text: string; px: number; height: number } | null }
export function layoutTitle(context: CaptionContext, item: TitleStyle, boxWidth: number, boxHeight: number, frameHeight: number): TitleLayout;
export function drawTitle(context: CaptionContext, item: TitleStyle, boxWidth: number, boxHeight: number, frameHeight: number): TitleLayout | null;
