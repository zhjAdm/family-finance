const Decimal = require('decimal.js');

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}

function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1900-01-01') fail('请选择有效日期');
  const result = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(result.getTime()) || result.toISOString().slice(0, 10) !== value) fail('请选择有效日期');
  return result;
}

function amount(value, isSnapshot = false) {
  const pattern = isSnapshot ? /^-?(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/ : /^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/;
  if (typeof value !== 'string' || !pattern.test(value)) {
    fail('金额最多 16 位整数和 2 位小数');
  }
  const result = new Decimal(value);
  if (!isSnapshot && result.isZero()) fail('金额必须大于 0');
  return result.toFixed(2);
}

function id(value, label) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > 9223372036854775807n) {
    fail('请选择' + label);
  }
  return BigInt(value);
}

module.exports = { fail, date, amount, id };
