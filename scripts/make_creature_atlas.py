from PIL import Image
import os
ORDER = ["rat", "hound", "crow", "moth", "eel", "pilgrim", "sentinel",
         "warden", "npc_guard", "npc_merchant", "npc_townsfolk", "npc_keeper"]
D = "/home/scott/Repo/Online_Resume/OnlineResume/wwwroot/webgpu/models"
atlas = Image.new("RGB", (2048, 1536), (24, 22, 30))
for i, name in enumerate(ORDER):
    p = os.path.join(D, name + "_tex.png")
    im = Image.open(p).convert("RGB").resize((512, 512))
    atlas.paste(im, ((i % 4) * 512, (i // 4) * 512))
    print(name, "tile", i)
out = os.path.join(D, "creature_atlas.png")
atlas.save(out)
print("saved", out, os.path.getsize(out))
