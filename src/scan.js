'use strict';
/* APOSENTADO (v4.0.1, item N8 do dogfooding de um jogo comercial) — NÃO É
   MAIS O NÚCLEO LEGADO.

   Este arquivo era o scanner v1.0.0, órfão (main.js e os testes
   usam scanner.js) e perigoso: sobre a demo real de um jogo comercial ele
   afirmava "UE5 (IoStore)" sem ler versão, acusava falso AES nos
   .pak (procurava a magia na cabeça; no Unreal ela fica no rodapé)
   e estimava 82.391.221 strings. O nome ainda colidia com
   scanner.js — quem importava o módulo errado recebia o veredito
   errado com cara de oficial.

   O conteúdo legado foi substituído por um re-export do núcleo
   atual (scanner.js): require('./scan') devolve exatamente o mesmo
   módulo que require('./scanner'), sem nenhum veredito legado
   acessível. O ARQUIVO fica porque há pausa de exclusão vigente
   (nada se apaga sem decisão de quem mantém o projeto); quando ela cair,
   este arquivo pode sair do pacote. */
module.exports = require('./scanner');
