import { Island } from './engine';
import { kindOf } from './kinds';

/** The one island of the app. `island.alert({ kind: 'mail', title: 'New mail' })` */
export const island = new Island(kindOf);
export { defineKind } from './kinds';
export type { Action, Input, Message, Priority, Tone } from './engine';
