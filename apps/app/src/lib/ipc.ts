import { invoke as tauriInvoke } from '@tauri-apps/api/core';

import type { CommandError } from './bindings/CommandError';

/** A failed command, carrying the backend's structured error. */
export class IpcError extends Error {
  readonly error: CommandError;

  constructor(error: CommandError) {
    super(describe(error));
    this.name = 'IpcError';
    this.error = error;
  }
}

function describe(error: CommandError): string {
  switch (error.kind) {
    case 'provider':
      return `provider error: ${error.error.code}`;
    case 'notFound':
      return `${error.what} not found`;
    case 'invalid':
    case 'internal':
      return error.message;
  }
}

const KINDS = new Set(['provider', 'notFound', 'invalid', 'internal']);

export function isCommandError(value: unknown): value is CommandError {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    typeof value.kind === 'string' &&
    KINDS.has(value.kind)
  );
}

/** Turns whatever a rejected invoke carries into an {@link IpcError}. */
export function toIpcError(reason: unknown): IpcError {
  if (reason instanceof IpcError) return reason;
  if (isCommandError(reason)) return new IpcError(reason);
  // Tauri itself rejects with strings, e.g. for unknown commands.
  const message =
    typeof reason === 'string'
      ? reason
      : reason instanceof Error
        ? reason.message
        : 'unknown error';
  return new IpcError({ kind: 'internal', message });
}

/** Invokes a backend command; failures reject with an {@link IpcError}. */
export async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await tauriInvoke<T>(command, args);
  } catch (reason) {
    throw toIpcError(reason);
  }
}
