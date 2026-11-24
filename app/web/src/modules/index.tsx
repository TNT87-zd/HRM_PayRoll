import { AccountsPage } from '../auth/accounts';
import type { ComponentType } from 'react';
/** Sibling modules register components by the path in routes.ts. */
export const modulePages: Record<string, ComponentType> = { '/manage/accounts': AccountsPage };
