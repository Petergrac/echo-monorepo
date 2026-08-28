/**
 * Jest stand-in for `@nestjs/bullmq`, which ships as a pure ESM package
 * ("type": "module", no CJS build) — Jest's CJS transform can't `require()` it, so
 * any spec that transitively imports it fails with `SyntaxError: Unexpected token
 * 'export'`. Wired via the `moduleNameMapper` entry in package.json's jest config.
 * Only the decorators/classes our code actually uses need a stand-in; real queue
 * behavior belongs in a live/integration test, not a unit spec.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function Processor(...args: unknown[]): ClassDecorator {
  return () => undefined;
}

export class WorkerHost {}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function InjectQueue(...args: unknown[]): ParameterDecorator {
  return () => undefined;
}

export const BullModule = {
  forRoot: () => ({}),
  forRootAsync: () => ({}),
  registerQueue: () => ({}),
};
