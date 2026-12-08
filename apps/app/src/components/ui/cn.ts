import { type ClassValue, clsx } from 'clsx';

/** Joins class names, dropping falsy ones. */
export function cn(...values: ClassValue[]): string {
  return clsx(values);
}
