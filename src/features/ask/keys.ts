import type { AiProgram } from '@/domain/types';

export const aiKeys = {
  /** Every status query starts with this. */
  status: ['ai', 'status'] as const,
  /** One program's status: a switch never shows the old program's (V1.4.2 design §2). */
  statusFor: (program: AiProgram, port: number) => ['ai', 'status', program, port] as const,
  /** The structured-answer check's result, per program, port and model (V1.4.2 design §3.2). */
  checkFor: (program: AiProgram, port: number, model: string) =>
    ['ai', 'check', program, port, model] as const,
  /** Every query over saved chats starts with this. */
  chats: ['ai', 'chats'] as const,
};
