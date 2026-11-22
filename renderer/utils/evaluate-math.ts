const numberPattern = /\d*\.?\d+(?:e[+-]\d+)?/y;

const fail = (): never => {
  throw new SyntaxError('The equation is invalid.');
};

const finite = (value: number) => (Number.isFinite(value) ? value : fail());

/**
Evaluates the arithmetic typed in a size input, for example `1920/2` or `(1280 - 80) * 0.5`.

Supports `+ - * /`, parentheses, decimals, a sign in front of a value and a value directly in front
of parentheses (`2(3)` is `2*3`). It is a small recursive descent parser: nothing is executed.

Throws a `SyntaxError` when the expression is invalid or its result is not a finite number
(same as the `string-math` package it replaces).
*/
export const evaluateMath = (expression: string): number => {
  let index = 0;

  const skipSpaces = () => {
    while (index < expression.length && /\s/.test(expression[index])) {
      index++;
    }
  };

  // A number, a group in parentheses, or one of those with a sign right in front of it
  const parseFactor = (): number => {
    const character = expression[index];

    if (character === '+' || character === '-') {
      index++;
      const value = parseFactor();
      return character === '-' ? -value : value;
    }

    if (character === '(') {
      index++;
      const value = parseExpression();

      if (expression[index] !== ')') {
        return fail();
      }

      index++;
      return value;
    }

    numberPattern.lastIndex = index;
    const match = numberPattern.exec(expression);

    if (!match) {
      return fail();
    }

    index += match[0].length;
    return finite(Number(match[0]));
  };

  const parseTerm = (): number => {
    let value = parseFactor();

    for (;;) {
      skipSpaces();
      const operator = expression[index];

      if (operator === '*' || operator === '/') {
        index++;
        skipSpaces();
      } else if (operator !== '(') {
        return value;
      }

      const right = parseFactor();
      value = finite(operator === '/' ? value / right : value * right);
    }
  };

  // Leaves `index` on the first character that is not part of the expression
  function parseExpression(): number {
    skipSpaces();
    let value = parseTerm();

    for (;;) {
      const operator = expression[index];

      if (operator !== '+' && operator !== '-') {
        return value;
      }

      index++;
      skipSpaces();
      const right = parseTerm();
      value = finite(operator === '+' ? value + right : value - right);
    }
  }

  const result = parseExpression();

  if (index !== expression.length) {
    return fail();
  }

  // Not `-0`
  return result + 0;
};
