export const default_profile = `
# default profile
source /etc/util.sh
source /etc/jsh-default.sh
source /etc/alias.sh
awaitWorld
predicates
inventory
comms
dodgem
sidestep
separate
trauma
sounds
spots auto

`.trim();

export const empty_profile = `
# empty profile: maybe source something?
# source /etc/util.sh
# source /etc/jsh-default.sh
# source /etc/alias.sh
`.trim();

export type ProfileKey = keyof typeof import("./profiles");
