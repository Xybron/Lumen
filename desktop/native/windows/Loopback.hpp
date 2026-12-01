#pragma once

namespace lumen {
// POD storage: usable in the nonpaged driver data section, with no CRT startup,
// allocation, floating point or STL. Callers serialize with the driver's lock.
struct Loopback {
    // Keep this shared header independent of user-mode CRT headers: it also
    // compiles inside the kernel audio driver, which supplies its own CRT.
    using Position = unsigned long long;
    using Frame = unsigned int;
    static_assert(sizeof(Position) == 8 && sizeof(Frame) == 4, "Fixed-width audio storage is required.");
    static constexpr Position capacity = 16384;
    static constexpr Position noReader = ~Position{0};
    static constexpr Position delay = 960; // 20 ms at 48 kHz
    Frame frames[capacity]; // two packed signed 16-bit samples
    Position written;
    Position lastWrite100ns;

    void write(const unsigned char* bytes, Frame count, Position now100ns) {
        for (Frame i = 0; i < count; ++i) {
            const auto p = bytes + i * 4;
            frames[(written + i) % capacity] = Frame(p[0]) | Frame(p[1]) << 8 | Frame(p[2]) << 16 | Frame(p[3]) << 24;
        }
        written += count;
        lastWrite100ns = now100ns;
    }
    void read(unsigned char* output, Frame count, Position& cursor, Position now100ns) const {
        // A disconnected writer never replays an old tail on a later capture.
        if (!lastWrite100ns || now100ns - lastWrite100ns > 1500000) cursor = noReader;
        if (cursor == noReader && lastWrite100ns && now100ns - lastWrite100ns <= 1500000)
            cursor = written > delay ? written - delay : 0;
        if (cursor != noReader && (cursor > written || written - cursor > 4096))
            cursor = written > delay ? written - delay : 0;
        for (Frame i = 0; i < count; ++i) {
            Frame packed = 0;
            if (cursor != noReader && cursor < written) packed = frames[cursor++ % capacity];
            // Microphone WaveRT format is signed 32-bit stereo PCM.
            Frame left = (packed & 0xffffu) << 16, right = packed & 0xffff0000u;
            auto p = output + i * 8;
            for (unsigned b = 0; b < 4; ++b) { p[b] = (unsigned char)(left >> (b * 8)); p[b + 4] = (unsigned char)(right >> (b * 8)); }
        }
    }
};
}
