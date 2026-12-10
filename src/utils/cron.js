// Supports cron-parser v4 (parseExpression) and v5 (CronExpressionParser.parse).
const cronParser = require("cron-parser");

function parse(expr, options) {
  if (typeof cronParser.parseExpression === "function") {
    return cronParser.parseExpression(expr, options);
  }
  return cronParser.CronExpressionParser.parse(expr, options);
}

function nextCronRun(expr, from) {
  return parse(expr, { currentDate: from }).next().toDate().toISOString();
}

function isValidCron(expr) {
  try {
    nextCronRun(expr, new Date());
    return true;
  } catch {
    return false;
  }
}

module.exports = { nextCronRun, isValidCron };
