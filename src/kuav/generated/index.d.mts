import type { MountedBlock } from './runtime.mjs';
export type KuavMountFn<P = Record<string, unknown>> = (
  rawProps?: P,
  parentId?: number,
  anchorId?: number,
  slots?: Record<string, unknown>,
) => MountedBlock;
export declare const mountKuavTelemetryStrip: KuavMountFn;
export declare const mountNBadge: KuavMountFn;
export declare const mountNKbd: KuavMountFn;
export declare const mountNProgress: KuavMountFn;
