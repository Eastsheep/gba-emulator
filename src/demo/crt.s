.syntax unified
.cpu arm7tdmi
.section .head,"ax"
.arm
.global _start
_start: b go
.space 156
.ascii "STARDRIFT\0\0\0"
.ascii "ZSDE"
.ascii "00"
.byte 0x96
.space 13
.ascii "SRAM_V113\0\0\0"
go: ldr r0,=main+0
 mov lr,pc
 bx r0
1: b 1b
.text
.thumb
.global __aeabi_uidivmod,__aeabi_idiv,__aeabi_uidiv,__aeabi_idivmod
.thumb_func
__aeabi_uidivmod:
.thumb_func
__aeabi_idivmod:
.thumb_func
__aeabi_uidiv:
.thumb_func
__aeabi_idiv:
 swi 6
 bx lr
