import { z } from 'zod';

/** The database counts characters, and JavaScript counts some of them twice. PostgreSQL takes no NUL. */
export const questionSchema = z.string().trim().min(1).refine((text) => [...text].length <= 1000 && !text.includes('\0'));
