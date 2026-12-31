// What each hero wears on the battle stage: which of the parts fitted to their
// body (gear_CALLING.bin, from scripts/build_gear.py) an item is made of, and
// the colours it is dyed.  An item grows grander with its tier: the heavy line
// in shells and plates, the quick one in coats and capes, and the third, for
// those who work with the mind, in tunics, robes and mantles.

// In the order build_gear.py numbers them.
export const PARTS = ["chest", "chest_heavy", "pauldron", "pauldron_heavy", "tassets", "belt",
    "vest", "jacket", "flare", "cape", "tunic", "robe", "capelet", "collar", "clasp",
    "band", "brow", "visor", "crest", "goggles", "circlet", "crown", "feathers",
    "glove", "cuff", "bracer", "coils",
    "boot_low", "boot_high", "kneeguard", "greave", "sole", "fall", "tunic_fall", "robe_fall"];

// [parts, main, second, trim, gem]; a part marked ^ is of the trim's metal,
// edged with the second colour.
const WORN = {
    // Shells and plates.
    "scale-coat": ["chest belt", "#2f8f7a", "#1f5a50", "#d9b45a", "#e8543c"],
    "chain-hauberk": ["chest pauldron tassets belt", "#8fa3bd", "#3b4a63", "#e4e9f2", "#3fa7e0"],
    "vault-harness": ["chest_heavy pauldron_heavy tassets belt collar", "#eceff5", "#c23a32", "#e8b93e", "#38c6f0"],
    // Coats and capes.
    "leather-jerkin": ["vest belt", "#b5652c", "#6d3a1c", "#e2b566", "#4fb8a0"],
    "studded-coat": ["jacket flare belt pauldron", "#a02f3c", "#4c1c2a", "#e6c868", "#f0a030"],
    "eelskin-coat": ["jacket flare cape fall clasp belt", "#127f86", "#0d3f52", "#c9ecef", "#8af04e"],
    // Tunics, robes and mantles.
    "quilted-robe": ["tunic tunic_fall belt", "#e9e2cf", "#a8c93f", "#d2703a", "#4a9fd0"],
    "ward-plate": ["tunic tunic_fall chest^ pauldron^ belt", "#3f6fd0", "#24386f", "#f0f2f6", "#ffd24a"],
    "choir-mantle": ["robe robe_fall capelet collar clasp belt", "#3a2a6b", "#c9c2ee", "#d8dbe6", "#d06bff"],

    "pot-helm": ["band", "#c8413a", "#7a2420", "#e2b566", "#ffd24a"],
    "visored-helm": ["band visor", "#5b6f8c", "#33425a", "#dfe6f0", "#48d06a"],
    "vault-helm": ["band brow crest", "#eceff5", "#c23a32", "#e8b93e", "#38c6f0"],
    "scout-hood": ["band goggles", "#4a7a3a", "#2c4a26", "#b98a48", "#ffb04a"],
    "hunter-mask": ["goggles feathers", "#5a3a2a", "#4a2c1e", "#c9a25a", "#ff7a3a"],
    "owl-mask": ["circlet brow feathers", "#e8e2d2", "#8a6a44", "#d8c07a", "#ffd24a"],
    "iron-helm": ["circlet", "#9aa3b2", "#5b6474", "#aeb7c6", "#e8543c"],
    "wire-circlet": ["circlet feathers", "#dfe6f0", "#9fb4d8", "#e8ecf5", "#4aa8ff"],
    "lamp-crown": ["crown", "#e8b93e", "#a87a20", "#f0c84a", "#ffe890"],

    "riveted-mitts": ["glove", "#6b4a34", "#40291c", "#c9a25a", "#e8543c"],
    "chain-gauntlets": ["glove cuff", "#8fa3bd", "#3b4a63", "#e4e9f2", "#3fa7e0"],
    "works-gauntlets": ["glove cuff bracer", "#eceff5", "#c23a32", "#e8b93e", "#38c6f0"],
    "leather-gloves": ["glove", "#8a4a22", "#5c3016", "#e2b566", "#4fb8a0"],
    "archer-gloves": ["glove bracer", "#a02f3c", "#c98a3c", "#e6c868", "#f0a030"],
    "clockwork-gloves": ["glove coils", "#127f86", "#b07a2c", "#e6b84e", "#8af04e"],
    "cloth-wraps": ["glove", "#e9e2cf", "#b8ad90", "#d2703a", "#4a9fd0"],
    "inked-gloves": ["glove cuff", "#26305e", "#161c3c", "#6fa0f0", "#ffd24a"],
    "glass-gloves": ["glove coils", "#6a4fc0", "#a8dcf0", "#e4f4fc", "#d06bff"],

    "hobnail-boots": ["boot_low sole", "#6b4a34", "#2c1e16", "#c9a25a", "#e8543c"],
    "shod-boots": ["boot_high sole", "#8fa3bd", "#3b4a63", "#e4e9f2", "#3fa7e0"],
    "vault-sabatons": ["boot_high greave kneeguard sole", "#eceff5", "#c23a32", "#e8b93e", "#38c6f0"],
    "trail-boots": ["boot_low sole", "#8a4a22", "#3c2212", "#e2b566", "#4fb8a0"],
    "runner-boots": ["boot_high sole", "#a02f3c", "#4c1c2a", "#e6c868", "#f0a030"],
    "quiet-treads": ["boot_high kneeguard sole", "#127f86", "#0d3f52", "#c9ecef", "#8af04e"],
    "felt-slippers": ["boot_low", "#e9e2cf", "#a8c93f", "#d2703a", "#4a9fd0"],
    "pilgrim-sandals": ["boot_low sole", "#3f6fd0", "#24386f", "#f0f2f6", "#ffd24a"],
    "tide-walkers": ["boot_high greave", "#3a2a6b", "#8f86d8", "#d8dbe6", "#d06bff"],
};

// What the town's people wear, each fitted to them alone and holding no more
// than this (gear_NPC.bin): two hold the gate, one keeps the town's papers.
export const TOWN_WEAR = {
    npc_guard: ["chest^ pauldron^ cape fall clasp belt band^ glove boot_high sole", "#96231f", "#4a1614", "#aeb7c6", "#d9b45a"],
    npc_keeper: ["robe robe_fall collar clasp belt boot_low", "#2f3f63", "#c9b27a", "#d9b45a", "#4aa8ff"],
    npc_merchant: ["jacket flare belt collar boot_high", "#8a2f35", "#3d2320", "#d9a648", "#4fb8a0"],
    npc_townsfolk: ["tunic tunic_fall belt boot_low", "#5f7d4a", "#e2d6b8", "#a9793f", "#d2703a"],
    npc_townsfolk_b: ["vest belt boot_high sole", "#7a5230", "#3f2a1a", "#c9a25a", "#4fb8a0"],
    npc_townsfolk_c: ["tunic tunic_fall capelet belt boot_low", "#a8503a", "#3f5470", "#d8c49a", "#4a9fd0"],
};

// What those who live in the vault wear: the first two, the town's own clothes;
// the others, a hero's body in robes and coats of their own dye.
export const VAULT_WEAR = {
    "ash-pilgrim": ["robe robe_fall capelet collar clasp belt boot_low sole", "#77736c", "#a29c90", "#5a4636", "#7a2f38"],
    "road-stranger": ["jacket flare cape collar clasp belt glove boot_high sole", "#5b4330", "#3a2b20", "#7d6a4c", "#3f5a3a"],
};

// What is found rather than bought is edged by how rare it is.
const RARE = { uncommon: "#5fd06a", rare: "#4f9cf0", epic: "#c070f0", legendary: "#ffa53a" };

// The same clothes in other dyes, for one of the town who is there twice.
const OTHER_DYES = [null, ["#4d6680", "#c9bfa6"], ["#8a6a2c", "#4a3a2a"], ["#5d4a78", "#cdb98a"]];

/** What to draw for one of the town, in the nth of their dyes. */
export function townLook(name, n = 0) {
    const look = gearLook([name]), other = OTHER_DYES[n % OTHER_DYES.length];
    if (other) for (const [part, dyes] of look) look.set(part, [dye(other[0]), dye(other[1]), dyes[2], dyes[3]]);
    return look;
}

/** #RRGGBB as the view's own linear light. */
export function dye(hex) {
    return [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
}

export const wornIds = () => Object.keys(WORN);

/** What to draw for things worn, each an item's id and, after a star, its
 *  rarity: the number of a part to the four colours it takes. */
export function gearLook(worn) {
    const look = new Map();
    for (const w of worn) {
        const [id, rarity = ""] = w.split("*");
        const item = WORN[id] || TOWN_WEAR[id] || VAULT_WEAR[id];
        if (!item) continue;
        const [parts, main, second, trim, gem] = item;
        const dyes = [main, second, RARE[rarity] || trim, gem].map(dye);
        for (const p of parts.split(" ")) {
            const metal = p.endsWith("^");
            look.set(PARTS.indexOf(metal ? p.slice(0, -1) : p), metal ? [dyes[2], dyes[0], dyes[1], dyes[3]] : dyes);
        }
    }
    return look;
}
