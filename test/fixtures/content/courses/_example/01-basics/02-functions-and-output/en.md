---
title: Functions and output
---

A **function** is a named piece of code that can be called many times.

```js
function double(number) {
  return number * 2;
}

console.log(double(4)); // 8
```

`number` is a parameter of the function, `4` is an argument. The word `return` sets the result of the call.

:::warning
`console.log` only prints a value. To give a result back, a function needs `return`.
:::
