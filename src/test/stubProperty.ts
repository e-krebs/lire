import { onTestFinished, vi } from "vitest";

const define = ({
  target,
  key,
  descriptor,
}: {
  target: object;
  key: string;
  descriptor: PropertyDescriptor;
}): void => {
  const original = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, ...descriptor });
  onTestFinished(() => {
    if (original) Object.defineProperty(target, key, original);
    else Reflect.deleteProperty(target, key);
  });
};

export const stubGetter = ({
  target,
  key,
  value,
}: {
  target: object;
  key: string;
  value: unknown;
}): void => {
  define({ target, key, descriptor: { get: () => value } });
};

// Replaces a method for the current test and puts the original back when it ends.
export const stubMethod = <Args extends unknown[], Result>({
  target,
  key,
  impl,
}: {
  target: object;
  key: string;
  impl: (...args: Args) => Result;
}) => {
  const fn = vi.fn(impl);
  define({ target, key, descriptor: { value: fn, writable: true } });
  return fn;
};
