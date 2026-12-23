/** The driver's random pitch table (0x80088268); the first 129 bytes are the MGS driver's too. */
const HEX =
  "9f3cb252af45c789107fe09ddc1f611639c99ceb570866f85a24bf0e3e154bdb"
  + "abf5310c430255de41dabdae19b04857baa3360bf9df17a8040ce091185dddd3"
  + "288af211596f060a342a79ac5ea783c639c1b43a3ffe4fef1f0030994c2883ed"
  + "8a2f2c663fd66cb74922bc65facf02b146f09ad7e20f11c574f67a2c8ffb196a"
  + "e575514affb87f62db4f14e8c2d662b9c2ada6d529f7142e6c188ea4c1a07e32"
  + "a9bee615b67df8a0e6127a6747d20358fdd19e319b5054a5ec7270d5b69b827c"
  + "a1c572b9a8338beb599e29878e36ad86eae4d43792ae45f06e24d0f3cb9571e8"
  + "c638ed7144222b60c026f9535ac42d74c8508df7ac0179bd52105e67b001a6ff";
export const KCET_RANDOM = Int8Array.from(HEX.match(/../g) ?? [], (h) => Number.parseInt(h, 16));
