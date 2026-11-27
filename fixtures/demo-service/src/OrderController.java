package com.example.orders;

import org.springframework.web.bind.annotation.*;
import org.springframework.kafka.annotation.KafkaListener;

@RestController
@RequestMapping("/v1/orders")
public class OrderController {

    @PostMapping
    public OrderDTO create(@RequestBody CreateOrderRequest request) {
        return orderService.create(request);
    }

    @GetMapping("/{id}")
    public OrderDTO get(@PathVariable String id) {
        return orderService.find(id);
    }

    @GetMapping
    public OrderPage list(@RequestParam(defaultValue = "0") int page) {
        return orderService.list(page);
    }
}
