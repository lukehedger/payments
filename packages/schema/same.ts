// True only when Left and Right accept the same values. Wrap it in Assert, so a schema that drifts from the core's type fails to compile.
export type Same<Left, Right> = [Left] extends [Right]
  ? [Right] extends [Left]
    ? true
    : false
  : false;

export type Assert<Condition extends true> = Condition;
