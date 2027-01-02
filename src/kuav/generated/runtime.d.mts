// 由 @kuaw/kuav-target 的 sync.mjs 生成，不要手改：下次生成会盖掉。
export interface KuavCell<T = unknown> { value: T }
export interface MountedBlock { readonly rootIds: number[]; dispose(): void }
export function shallowRef<T>(v: T): KuavCell<T>;
export function connectKuawRuntimeBridge(b: unknown): void;
export function retheme(): void;
/** 自己起一套颜色，不跟 kuaw 的主题走 */
export function defineKuavTheme(name: string, vars: Readonly<Record<string, string | number>>): void;
export function setKuavTheme(name: string): void;
