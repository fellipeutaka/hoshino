import { neon } from '@neondatabase/serverless'
import { drizzle } from 'drizzle-orm/neon-http'

import * as schema from './schema.ts'
import { env } from '#/config/env.ts';

const sql = neon(env.DATABASE_URL!)

export const db = drizzle(sql, { schema })
