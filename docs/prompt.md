You are an expert in website UI and UX. Transform this sketch into an interactive website that teaches the user to explore how a load travels through the memory hierarchy of a AMD Zen 5 processor.
Explain at the level of an computer engineering undergraduate.
Assume the processor has just come out of reset and its internal caches are still cold.
It must feature the major events:
- TLB miss
- translating VA to PA by performing table walk
- subsequent dTLB hit
- cache miss
- load from DRAM
- fill
depict the major units and their subblocks involved:
- MMU
- LSU
- L1, L2, L3 caches
- DRAM
L1D$ AMD Zen5:
48 KiB, 12 way VIPT
It is important to get the facts and transactions right.
Lookup relevant specs on the web.
Include a page providing evidence of the facts used.
Distribute the ToDos between sub agents.
~/nextcloud/notes/0-attachments/memory-hierarchy.drawio.png
