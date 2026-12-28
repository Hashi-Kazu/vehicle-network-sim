import type { Config } from '../core/types';
import type { ProtocolId } from '../core/save';
import basics from './basics.json';
import glossary from './glossary.json';
import comparison from './comparison.json';
import sentLessons from './lessons/sent.json';
import linLessons from './lessons/lin.json';
import canLessons from './lessons/can.json';
import canfdLessons from './lessons/canfd.json';
import sentQuizzes from './quizzes/sent.json';
import linQuizzes from './quizzes/lin.json';
import canQuizzes from './quizzes/can.json';
import canfdQuizzes from './quizzes/canfd.json';

export interface Lesson {
  id: string;
  title: string;
  /** 本文の段落。見出し付きの部分に分ける */
  parts: { title: string; body: string[]; points?: string[]; try?: { label: string; config?: Partial<Config>; fault?: string; sequence?: boolean; message: string } }[];
  /** テストの視点 */
  tests: { title: string; items: string[] }[];
}
export interface Quiz {
  id: string;
  kind: 'read' | 'fault';
  title: string;
  question: string;
  config: Partial<Config>;
  fault?: string;
  sequence?: number;
  /** 連続送信のとき、はじめに見せるフレーム(0から) */
  frame?: number;
  choices: string[];
  answer: string;
  hints: string[];
  explain: string;
  /** テストで正解を確かめるための条件。画面では使わない */
  proof: { label?: string; text?: string; code?: string };
}

/** 方式によらない基礎。widget は src/ui/Basics.tsx の、触って確かめる部品 */
export interface Basic {
  id: string;
  title: string;
  parts: { title: string; body: string[]; points?: string[]; widget?: 'wave' | 'bits' | 'drift' | 'parity' | 'line' | 'error' }[];
  questions: { question: string; choices: string[]; answer: string; explain: string }[];
}

export const BASICS = basics as Basic[];
export const LESSONS = { sent: sentLessons, lin: linLessons, can: canLessons, canfd: canfdLessons } as unknown as Record<ProtocolId, Lesson[]>;
export const QUIZZES = { sent: sentQuizzes, lin: linQuizzes, can: canQuizzes, canfd: canfdQuizzes } as unknown as Record<ProtocolId, Quiz[]>;
export const GLOSSARY = glossary as { term: string; en: string; text: string; where: string }[];
export const COMPARISON = comparison as { item: string; sent: string; lin: string; can: string; canfd: string }[];
