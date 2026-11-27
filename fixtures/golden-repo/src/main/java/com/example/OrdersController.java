package com.example.orders;

import org.springframework.web.bind.annotation.*;
import org.springframework.kafka.annotation.KafkaListener;

@RestController
@RequestMapping("/api")
public class OrdersController {

    @PostMapping("/orders")
    public Order createOrder(@RequestBody CreateOrderRequest request) {
        return service.create(request);
    }

    @GetMapping("/orders/{orderId}")
    public Order getOrder(@PathVariable String orderId) {
        return service.find(orderId);
    }

    @KafkaListener(topics = "order.created", groupId = "order-indexer")
    public void onOrderCreated(OrderEvent event) {
        indexer.index(event);
    }

    @Scheduled(fixedDelay = 5000)
    public void reconcileOrders() {
        service.reconcile();
    }
}
