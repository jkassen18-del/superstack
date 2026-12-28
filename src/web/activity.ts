import type { Entry } from '../shared/answers';

const levels: Record<string, string> = { public: 'everyone on the internet', company: 'the whole company', team: 'its team', private: 'its author only' };
const roles: Record<string, string> = { viewer: 'a viewer', editor: 'an editor', owner: 'an owner', member: 'a member', guest: 'a guest', admin: 'an admin' };
/** The parts of a detail such as `claude.ai refused`. */
const through = (detail: string | null, did: string) => { const [host, how] = (detail ?? 'an assistant').split(' '); return `${how === 'refused' ? 'was refused when an assistant from' : 'used an assistant from'} ${host} ${how === 'refused' ? 'tried ' : ''}to ${did}`; };
/** The parts of a detail such as `team to public`. */
const turn = (detail: string | null) => { const [from = '', to = ''] = (detail ?? '').split(' to '); return { from, to }; };

/** What each entry says after the name of the person who did it. `whom` and `team` are names. */
const WORDS: Record<string, (whom: string, team: string, detail: string | null) => string> = {
  'account.join': () => 'joined',
  'account.passkeys': () => 'made a new passkey, which replaced the old ones',
  'account.recover': () => 'used a recovery code',
  'account.codes': () => 'made new recovery codes',
  'account.reset': (whom) => `made a recovery link for ${whom}`,
  'account.disable': (whom) => `disabled the account of ${whom}`,
  'account.enable': (whom) => `enabled the account of ${whom}`,
  'account.kind': (whom, _, detail) => `made ${whom} ${roles[turn(detail).to]}`,
  'account.admin': (whom, _, detail) => (detail === 'granted' ? `made ${whom} an admin` : `took the admin role from ${whom}`),
  'passkey.add': () => 'added a passkey',
  'passkey.remove': () => 'removed a passkey',
  'invitation.create': (_, __, detail) => `invited someone as ${roles[detail ?? 'member']}`,
  'invitation.withdraw': () => 'withdrew an invitation',
  'team.create': (_, team) => `made the team ${team}`,
  'team.theme': (_, team) => `changed the look of ${team}`,
  'team.role': (whom, team, detail) => (turn(detail).to === 'none' ? `removed ${whom} from ${team}` : `made ${whom} ${roles[turn(detail).to]} of ${team}`),
  'page.publish': (_, team, detail) => `published a page of ${team} for ${levels[turn(detail).to]}`,
  'page.level': (_, team, detail) => `opened a page of ${team} to ${levels[turn(detail).to]}, before that to ${levels[turn(detail).from]}`,
  'page.share': (whom, team, detail) => `shared a page of ${team} with ${whom}, who can ${detail === 'edit' ? 'edit' : 'read'} it`,
  'page.unshare': (whom, team) => `stopped sharing a page of ${team} with ${whom}`,
  'page.trash': (_, team) => `moved a page of ${team} to the trash`,
  'page.restore': (_, team) => `brought back a page of ${team} from the trash`,
  'page.purge': (_, team) => `deleted a page of ${team} for good`,
  'page.protect': (_, team, detail) => (detail?.startsWith('on') ? `protected a page of ${team}, with ${detail.slice(3)} named reviewers` : `ended the protection of a page of ${team}`),
  'proposal.approve': (whom, team) => `approved a change by ${whom} to a page of ${team}`,
  'proposal.publish': (whom, team, detail) => `published a change by ${whom} to a page of ${team} for ${levels[detail ?? '']}`,
  'api.add': (_, team, detail) => `added an API to ${team} for ${levels[detail ?? '']}`,
  'api.replace': (_, team) => `put a new file in the place of an API of ${team}`,
  'api.level': (_, team, detail) => `opened an API of ${team} to ${levels[turn(detail).to]}, before that to ${levels[turn(detail).from]}`,
  'api.share': (whom, team) => `shared an API of ${team} with ${whom}`,
  'api.unshare': (whom, team) => `stopped sharing an API of ${team} with ${whom}`,
  'api.trash': (_, team) => `moved an API of ${team} to the trash`,
  'api.restore': (_, team) => `brought back an API of ${team} from the trash`,
  'api.purge': (_, team) => `deleted an API of ${team} for good`,
  'comment.remove': (whom, team) => `deleted a comment of ${whom} on a page of ${team}`,
  'assistant.connect': (_, __, detail) => { const [host, may] = (detail ?? 'somewhere read').split(' '); return `connected an assistant from ${host}, which can ${may === 'drafts' ? 'read pages and write private drafts' : 'only read pages'}`; },
  'assistant.disconnect': (_, __, detail) => `disconnected an assistant from ${detail ?? 'somewhere'}`,
  'assistant.search': (_, __, detail) => through(detail, 'search'),
  'assistant.read': (_, __, detail) => through(detail, 'read a page'),
  'assistant.export': (_, __, detail) => through(detail, 'export a page'),
  'assistant.teams': (_, __, detail) => through(detail, 'list the teams'),
  'assistant.drafts': (_, __, detail) => through(detail, 'list private drafts'),
  'assistant.read-draft': (_, __, detail) => through(detail, 'read a private draft'),
  'assistant.create': (_, __, detail) => through(detail, 'start a private draft'),
  'assistant.update': (_, __, detail) => through(detail, 'change a private draft'),
  'page.transfer': (whom, team) => `gave a private page of ${team} to ${whom}`,
};
export const known = Object.keys(WORDS);

/** One entry as a sentence, seen by the account `me`. */
export function sentence(entry: Entry, me: string) {
  const who = entry.actor === me ? 'You' : entry.actorName ?? 'Someone', team = entry.teamName ?? 'a team';
  const whom = entry.subject === me ? (entry.actor === me ? 'yourself' : 'you') : entry.subjectName ?? 'someone';
  return `${who} ${WORDS[entry.action]?.(whom, team, entry.detail) ?? `did something that this version does not know: ${entry.action}`}`;
}
