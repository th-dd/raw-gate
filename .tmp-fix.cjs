const fs = require("fs");
let s = fs.readFileSync("AGENTS.md", "utf8");
s = s.replace(/(^|[^\\])\`(\d+(?:\.\d+)*)/g, (m, pre, num) => pre + "§" + num);
s = s.split("\\`").join("`");
fs.writeFileSync("AGENTS.md", s);
console.log("ok");
