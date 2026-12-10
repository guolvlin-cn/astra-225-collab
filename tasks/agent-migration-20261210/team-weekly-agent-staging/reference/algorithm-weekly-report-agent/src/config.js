const fs = require('fs');
const path = require('path');
const membersFile = process.env.TEAM_MEMBERS_FILE || '';
let members = {};
if (membersFile && fs.existsSync(membersFile)) {
  members = JSON.parse(fs.readFileSync(membersFile, 'utf8'));
}
module.exports = {
  members,
  reportRoot: process.env.TEAM_WEEKLY_REPORT_ROOT || path.resolve(__dirname, '..', 'data', 'legacy'),
  outputRoot: process.env.TEAM_WEEKLY_OUTPUT_ROOT || path.resolve(__dirname, '..', 'output'),
  MINIMAX: {
    baseUrl: process.env.MINIMAX_BASE_URL || 'https://api.minimaxi.com/anthropic',
    model: process.env.MINIMAX_MODEL || 'MiniMax-M3',
  },
};
