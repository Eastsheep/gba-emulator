ENTRY(_start)
SECTIONS{ .text 0x08000000 : { *(.head) *(.text*) *(.rodata*) *(.data*) } .bss 0x03000000 (NOLOAD) : { *(.bss*) *(COMMON) } /DISCARD/ : { *(.ARM*) *(.comment*) *(.debug*) } }
