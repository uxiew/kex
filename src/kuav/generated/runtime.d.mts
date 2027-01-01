export interface ExternalKuawBridge {
  readonly batch: {
    op(o: number, a: number, b?: number, c?: number): void;
    text(id: number, s: string, ack: number): void;
    hint(id: number, s: string): void;
    words(o: number, a: (number | string)[]): void;
    commit(): void;
  };
  alloc(span?: number): number;
  release(id: number, span?: number): void;
  allocBlueprintId(): number;
}
export interface KuawRef<T> { value: T; }
export interface MountedBlock { readonly rootIds: number[]; dispose(): void; }
export function shallowRef<T>(v: T): KuawRef<T>;
export function defineKuavTheme(name: string, vars: Readonly<Record<string, string | number>>): void;
export function setKuavTheme(name: string): void;
export function connectKuawRuntimeBridge(b: ExternalKuawBridge | null): void;
